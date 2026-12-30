import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { bankAppLabel, isAllowedBankPackage, parseBankNotification } from "@/lib/bankNotifications/parse";
import { MATCH_WINDOW_AFTER_MS, MATCH_WINDOW_BEFORE_MS, expectedTransferAmount, matchCandidates, type SaleForMatch } from "@/lib/bankNotifications/match";

type Actor = { id: string; name: string };

const RETENTION_DAYS = 90;
const MAX_PER_HOUR = 300;

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const num = (value: Prisma.Decimal | number | null | undefined) => Number(value ?? 0);

export class BankNotificationError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

// ---------- HP ----------

/** Membuat token untuk satu HP. Token asli hanya dikembalikan sekali, lalu disimpan di aplikasi Android. */
export async function createDevice(name: string, actor: Actor) {
  const token = randomBytes(32).toString("base64url");
  const device = await prisma.bankNotificationDevice.create({
    data: { name: name.trim().slice(0, 80) || "HP", tokenHash: hash(token), createdById: actor.id, createdByName: actor.name },
  });
  return { id: device.id, name: device.name, token };
}

export async function listDevices() {
  return prisma.bankNotificationDevice.findMany({
    where: { revokedAt: null },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, createdByName: true, createdAt: true, lastSeenAt: true },
  });
}

export async function revokeDevice(id: string) {
  const result = await prisma.bankNotificationDevice.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
  if (!result.count) throw new BankNotificationError("HP tidak ditemukan atau sudah dicabut.", 404);
}

export async function deviceForToken(token: string | null) {
  if (!token || token.length < 20) return null;
  return prisma.bankNotificationDevice.findFirst({ where: { tokenHash: hash(token), revokedAt: null } });
}

// ---------- Terima notifikasi ----------

export type IncomingNotification = { packageName: string; title?: string | null; text?: string | null; postedAt: Date };

/**
 * Menyimpan notifikasi uang masuk lalu mencoba memasangkannya ke nota.
 * Yang tidak disimpan sama sekali: aplikasi selain bank, OTP/PIN, tanpa nominal, dan uang keluar.
 */
export async function ingestNotification(deviceId: string, input: IncomingNotification) {
  if (!isAllowedBankPackage(input.packageName)) return { stored: false as const, reason: "bukan aplikasi bank" };
  const parsed = parseBankNotification(input.title, input.text);
  if (parsed.sensitive) return { stored: false as const, reason: "berisi kode rahasia" };
  if (parsed.amount === null) return { stored: false as const, reason: "tanpa nominal" };
  // Hanya uang masuk yang jelas; uang keluar dan notifikasi yang arahnya tidak jelas tidak disimpan.
  if (parsed.direction !== "masuk") return { stored: false as const, reason: parsed.direction === "keluar" ? "uang keluar" : "bukan uang masuk" };

  const recent = await prisma.bankNotification.count({ where: { deviceId, createdAt: { gt: new Date(Date.now() - 3600_000) } } });
  if (recent >= MAX_PER_HOUR) throw new BankNotificationError("Terlalu banyak notifikasi dari HP ini dalam satu jam.", 429);

  const postedAt = Number.isNaN(input.postedAt.getTime()) ? new Date() : input.postedAt;
  const dedupeKey = hash(`${input.packageName}|${postedAt.getTime()}|${input.title ?? ""}|${input.text ?? ""}`);
  if (await prisma.bankNotification.findUnique({ where: { dedupeKey }, select: { id: true } })) return { stored: false as const, reason: "sudah diterima" };
  // SLM 2.8 juga membaca ringkasan grup: isi yang sama persis dalam 30 detik adalah transfer yang sama.
  const twin = await prisma.bankNotification.findFirst({
    where: { deviceId, packageName: input.packageName, text: input.text?.slice(0, 2000) ?? null, postedAt: { gte: new Date(postedAt.getTime() - 30_000), lte: new Date(postedAt.getTime() + 30_000) } },
    select: { id: true },
  });
  if (twin) return { stored: false as const, reason: "sudah diterima" };
  let row;
  try {
    row = await prisma.bankNotification.create({
      data: {
        deviceId,
        packageName: input.packageName,
        title: input.title?.slice(0, 300) ?? null,
        text: input.text?.slice(0, 2000) ?? null,
        postedAt,
        amount: parsed.amount,
        direction: parsed.direction,
        senderName: parsed.senderName,
        dedupeKey,
      },
    });
  } catch (error) {
    // Notifikasi yang sama terkirim dua kali (antrean HP dikirim ulang).
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return { stored: false as const, reason: "sudah diterima" };
    throw error;
  }
  await prisma.bankNotificationDevice.update({ where: { id: deviceId }, data: { lastSeenAt: new Date() } });
  await purgeOldText();
  const status = await autoMatch(row.id);
  return { stored: true as const, id: row.id, status };
}

async function purgeOldText() {
  await prisma.bankNotification.updateMany({
    where: { createdAt: { lt: new Date(Date.now() - RETENTION_DAYS * 86_400_000) }, OR: [{ text: { not: null } }, { title: { not: null } }] },
    data: { text: null, title: null },
  });
}

// ---------- Pencocokan ----------

async function salesAround(postedAt: Date): Promise<SaleForMatch[]> {
  const from = new Date(postedAt.getTime() - MATCH_WINDOW_BEFORE_MS);
  const to = new Date(postedAt.getTime() + MATCH_WINDOW_AFTER_MS);
  const taken = await prisma.bankNotification.findMany({ where: { status: "cocok", salesRecordId: { not: null } }, select: { salesRecordId: true } });
  const takenIds = taken.map((t) => t.salesRecordId!).filter(Boolean);
  const rows = await prisma.salesRecord.findMany({
    where: {
      // Draft ikut dicocokkan: Admin bisa mem-publish draft yang sudah dibayar dari menu Sudah Dibayar.
      approvalStatus: { in: ["approved", "pending_approval", "draft"] },
      isTestTransaction: false,
      OR: [{ transactionAt: { gte: from, lte: to } }, { transactionAt: null, createdAt: { gte: from, lte: to } }],
      ...(takenIds.length ? { id: { notIn: takenIds } } : {}),
    },
    select: { id: true, paymentMethod: true, total: true, initialPaymentAmount: true, initialPaymentMethod: true, paymentSplits: true, transactionAt: true, createdAt: true },
    take: 500,
  });
  return rows.map((r) => ({
    id: r.id,
    paymentMethod: r.paymentMethod,
    total: num(r.total),
    initialPaymentAmount: num(r.initialPaymentAmount),
    initialPaymentMethod: r.initialPaymentMethod,
    paymentSplits: r.paymentSplits,
    at: r.transactionAt ?? r.createdAt,
  }));
}

/** Satu nota cocok = langsung dipasangkan. Nol atau lebih dari satu = perlu dicek Owner. */
async function autoMatch(id: string) {
  const row = await prisma.bankNotification.findUnique({ where: { id } });
  if (!row || row.status !== "perlu_dicek" || row.salesRecordId) return row?.status ?? null;
  const candidates = matchCandidates(num(row.amount), row.postedAt, await salesAround(row.postedAt));
  // Arah "lain" (kata masuk/keluar tidak jelas) tidak pernah dipasangkan otomatis.
  const sure = candidates.length === 1 && row.direction === "masuk";
  await prisma.bankNotification.update({
    where: { id },
    data: sure
      ? { status: "cocok", salesRecordId: candidates[0], candidateSaleIds: candidates, matchedByName: "Otomatis", matchedAt: new Date() }
      : { candidateSaleIds: candidates },
  });
  if (sure) announceVerified(candidates[0]);
  return sure ? "cocok" : "perlu_dicek";
}

/** Push ke Admin dan packing; dijalankan di belakang supaya pencatatan notifikasi tidak menunggu. */
function announceVerified(saleId: string) {
  void import("@/lib/push/notify").then((m) => m.notifyPaymentVerified(saleId)).catch(() => undefined);
}

/** Nota sering dibuat setelah uang masuk: notifikasi 2 hari terakhir yang belum cocok dicoba lagi. */
export async function rematchOpen() {
  const open = await prisma.bankNotification.findMany({
    where: { status: "perlu_dicek", salesRecordId: null, postedAt: { gt: new Date(Date.now() - 2 * 86_400_000) } },
    select: { id: true },
    take: 100,
  });
  for (const row of open) await autoMatch(row.id);
}

export async function matchToSale(id: string, saleRef: string, actor: Actor) {
  const ref = saleRef.trim();
  const sale = await prisma.salesRecord.findFirst({
    where: { OR: [{ id: ref }, { transactionNumber: ref }], approvalStatus: { notIn: ["cancelled", "rejected"] } },
    select: { id: true },
  });
  if (!sale) throw new BankNotificationError("Nota tidak ditemukan.", 404);
  const taken = await prisma.bankNotification.findFirst({ where: { salesRecordId: sale.id, status: "cocok", id: { not: id } }, select: { id: true } });
  if (taken) throw new BankNotificationError("Nota ini sudah dipasangkan dengan uang masuk lain.", 409);
  const result = await prisma.bankNotification.updateMany({
    where: { id },
    data: { status: "cocok", salesRecordId: sale.id, matchedByName: actor.name, matchedAt: new Date() },
  });
  if (!result.count) throw new BankNotificationError("Notifikasi tidak ditemukan.", 404);
  announceVerified(sale.id);
}

export async function ignoreNotification(id: string, actor: Actor) {
  const result = await prisma.bankNotification.updateMany({ where: { id }, data: { status: "diabaikan", salesRecordId: null, matchedByName: actor.name, matchedAt: new Date() } });
  if (!result.count) throw new BankNotificationError("Notifikasi tidak ditemukan.", 404);
}

export async function reopenNotification(id: string) {
  const result = await prisma.bankNotification.updateMany({ where: { id }, data: { status: "perlu_dicek", salesRecordId: null, matchedByName: null, matchedAt: null } });
  if (!result.count) throw new BankNotificationError("Notifikasi tidak ditemukan.", 404);
}

// ---------- Tampilan ----------

export type SaleBrief = { id: string; transactionNumber: string | null; customerName: string; total: number; at: string; paymentMethod: string };

export type BankNotificationRow = {
  id: string;
  appLabel: string;
  title: string | null;
  text: string | null;
  postedAt: string;
  amount: number;
  direction: string;
  senderName: string | null;
  status: string;
  matchedByName: string | null;
  sale: SaleBrief | null;
  candidates: SaleBrief[];
  deviceName: string;
};

export async function listNotifications(status: "perlu_dicek" | "cocok" | "semua", take = 100): Promise<BankNotificationRow[]> {
  const rows = await prisma.bankNotification.findMany({
    where: status === "semua" ? {} : { status },
    orderBy: { postedAt: "desc" },
    take,
    include: { device: { select: { name: true } } },
  });
  const ids = new Set<string>();
  for (const r of rows) {
    if (r.salesRecordId) ids.add(r.salesRecordId);
    if (Array.isArray(r.candidateSaleIds)) for (const c of r.candidateSaleIds) if (typeof c === "string") ids.add(c);
  }
  const sales = ids.size
    ? await prisma.salesRecord.findMany({
        where: { id: { in: Array.from(ids) } },
        select: { id: true, transactionNumber: true, customerName: true, total: true, transactionAt: true, createdAt: true, paymentMethod: true },
      })
    : [];
  const byId = new Map(sales.map((s) => [s.id, { id: s.id, transactionNumber: s.transactionNumber, customerName: s.customerName, total: num(s.total), at: (s.transactionAt ?? s.createdAt).toISOString(), paymentMethod: s.paymentMethod }]));
  return rows.map((r) => ({
    id: r.id,
    appLabel: bankAppLabel(r.packageName),
    title: r.title,
    text: r.text,
    postedAt: r.postedAt.toISOString(),
    amount: num(r.amount),
    direction: r.direction,
    senderName: r.senderName,
    status: r.status,
    matchedByName: r.matchedByName,
    sale: r.salesRecordId ? byId.get(r.salesRecordId) ?? null : null,
    candidates: Array.isArray(r.candidateSaleIds)
      ? r.candidateSaleIds.flatMap((c) => (typeof c === "string" && byId.has(c) && c !== r.salesRecordId ? [byId.get(c)!] : [])).slice(0, 5)
      : [],
    deviceName: r.device.name,
  }));
}

export async function countNeedsCheck() {
  return prisma.bankNotification.count({ where: { status: "perlu_dicek" } });
}

/** Untuk detail nota (Owner): uang masuk yang sudah dipasangkan. */
export async function bankMatchForSale(saleId: string) {
  const row = await prisma.bankNotification.findFirst({ where: { salesRecordId: saleId, status: "cocok" }, orderBy: { postedAt: "desc" } });
  return row ? { appLabel: bankAppLabel(row.packageName), postedAt: row.postedAt.toISOString(), amount: num(row.amount), matchedByName: row.matchedByName } : null;
}

// ---------- Sudah dibayar (Admin & packing) ----------

/** Nota yang transfernya sudah cocok dengan uang masuk bank. */
export async function verifiedSaleIds(saleIds: string[]): Promise<Set<string>> {
  if (!saleIds.length) return new Set();
  const [rows, proofs] = await Promise.all([
    prisma.bankNotification.findMany({ where: { status: "cocok", salesRecordId: { in: saleIds } }, select: { salesRecordId: true } }),
    prisma.paymentProof.findMany({ where: { status: "disetujui", salesRecordId: { in: saleIds } }, select: { salesRecordId: true } }),
  ]);
  return new Set([...rows.map((r) => r.salesRecordId!), ...proofs.map((p) => p.salesRecordId)].filter(Boolean));
}

const PAID_DAYS = 14;

export type PaidRow = {
  saleId: string;
  transactionNumber: string | null;
  customerName: string;
  verifiedAt: string;
  dayKey: string;
  /** "draft" = belum dipublish; tombol Publish muncul di Sudah Dibayar. */
  approvalStatus: string;
  /** Nominal uang masuk dari notifikasi bank. */
  amount: number;
  confirmedAt: string | null;
  confirmedByName: string | null;
  deliveryOrderId: string | null;
  doStatus: string | null;
  packingStatus: string | null;
};

async function verifiedRecent(onlyUnconfirmed: boolean) {
  const rows = await prisma.bankNotification.findMany({
    where: {
      status: "cocok", salesRecordId: { not: null },
      matchedAt: { gt: new Date(Date.now() - PAID_DAYS * 86_400_000) },
      ...(onlyUnconfirmed ? { confirmedAt: null } : {}),
    },
    orderBy: { matchedAt: "desc" },
    take: 500,
    select: { salesRecordId: true, matchedAt: true, postedAt: true, amount: true, confirmedAt: true, confirmedByName: true },
  });
  const byId = new Map<string, { at: Date; amount: number; confirmedAt: Date | null; confirmedByName: string | null }>();
  for (const r of rows) if (!byId.has(r.salesRecordId!)) byId.set(r.salesRecordId!, { at: r.matchedAt ?? r.postedAt, amount: num(r.amount), confirmedAt: r.confirmedAt, confirmedByName: r.confirmedByName });
  // Bukti bayar yang disetujui Owner = sudah dibayar dan sudah dikonfirmasi.
  if (!onlyUnconfirmed) {
    const proofs = await prisma.paymentProof.findMany({
      where: { status: "disetujui", reviewedAt: { gt: new Date(Date.now() - PAID_DAYS * 86_400_000) } },
      orderBy: { reviewedAt: "desc" }, take: 500,
      select: { salesRecordId: true, reviewedAt: true, amount: true, reviewedByName: true },
    });
    for (const p of proofs) if (!byId.has(p.salesRecordId)) byId.set(p.salesRecordId, { at: p.reviewedAt!, amount: num(p.amount), confirmedAt: p.reviewedAt, confirmedByName: p.reviewedByName ? `${p.reviewedByName} (bukti bayar)` : "Owner (bukti bayar)" });
  }
  return byId;
}

const liveSale = { approvalStatus: { notIn: ["cancelled", "rejected"] } };

/** Nota terverifikasi 14 hari terakhir. `onlyUnconfirmed`: yang belum dikonfirmasi Admin. */
export async function listPaid(onlyUnconfirmed: boolean): Promise<PaidRow[]> {
  const verified = await verifiedRecent(onlyUnconfirmed);
  if (!verified.size) return [];
  const sales = await prisma.salesRecord.findMany({
    where: { id: { in: Array.from(verified.keys()) }, ...liveSale },
    select: { id: true, transactionNumber: true, customerName: true, approvalStatus: true, deliveryOrder: { select: { id: true, status: true, packingStatus: true } } },
  });
  return sales
    .map((sale) => {
      const v = verified.get(sale.id)!;
      return {
        saleId: sale.id,
        transactionNumber: sale.transactionNumber,
        customerName: sale.customerName,
        approvalStatus: sale.approvalStatus,
        verifiedAt: v.at.toISOString(),
        dayKey: new Date(v.at.getTime() + 7 * 3600_000).toISOString().slice(0, 10),
        amount: v.amount,
        confirmedAt: v.confirmedAt?.toISOString() ?? null,
        confirmedByName: v.confirmedByName,
        deliveryOrderId: sale.deliveryOrder?.id ?? null,
        doStatus: sale.deliveryOrder?.status ?? null,
        packingStatus: sale.deliveryOrder?.packingStatus ?? null,
      };
    })
    .sort((a, b) => b.verifiedAt.localeCompare(a.verifiedAt));
}

/** Angka di menu Sudah Dibayar: terverifikasi, belum dikonfirmasi Admin. */
export async function countPaidUnconfirmed() {
  const verified = await verifiedRecent(true);
  if (!verified.size) return 0;
  return prisma.salesRecord.count({ where: { id: { in: Array.from(verified.keys()) }, ...liveSale } });
}

/** Admin menekan Konfirmasi (satu customer bisa beberapa nota): nota hilang dari daftar Sudah Dibayar. */
export async function confirmPaid(saleIds: string[], actor: Actor) {
  const drafts = await prisma.salesRecord.count({ where: { id: { in: saleIds }, approvalStatus: "draft" } });
  if (drafts) throw new BankNotificationError("Masih ada draft. Tekan Publish dulu, baru Konfirmasi.", 409);
  const result = await prisma.bankNotification.updateMany({
    where: { salesRecordId: { in: saleIds }, status: "cocok", confirmedAt: null },
    data: { confirmedAt: new Date(), confirmedByName: actor.name },
  });
  if (!result.count) throw new BankNotificationError("Nota ini tidak ada di daftar Sudah Dibayar atau sudah dikonfirmasi.", 404);
  void import("@/lib/push/notify").then((m) => m.notifyReadyToShip(saleIds)).catch(() => undefined);
}

// ---------- Siap dikirim (tim packing, tanpa nominal) ----------

const openDo = { deliveryOrder: { is: { status: { not: "selesai" } } } };

async function confirmedRecent() {
  const all = await verifiedRecent(false);
  return new Map(Array.from(all).filter(([, v]) => v.confirmedAt));
}

/** Sudah dibayar, sudah dikonfirmasi Admin, DO belum selesai. Hilang sendiri setelah DO selesai. */
export async function listShippable(): Promise<PaidRow[]> {
  const verified = await confirmedRecent();
  if (!verified.size) return [];
  const sales = await prisma.salesRecord.findMany({
    where: { id: { in: Array.from(verified.keys()) }, ...liveSale, ...openDo },
    select: { id: true, transactionNumber: true, customerName: true, approvalStatus: true, deliveryOrder: { select: { id: true, status: true, packingStatus: true } } },
  });
  return sales
    .map((sale) => {
      const v = verified.get(sale.id)!;
      return {
        saleId: sale.id, transactionNumber: sale.transactionNumber, customerName: sale.customerName, approvalStatus: sale.approvalStatus,
        verifiedAt: v.at.toISOString(), dayKey: new Date(v.at.getTime() + 7 * 3600_000).toISOString().slice(0, 10),
        amount: 0, confirmedAt: v.confirmedAt?.toISOString() ?? null, confirmedByName: v.confirmedByName,
        deliveryOrderId: sale.deliveryOrder?.id ?? null, doStatus: sale.deliveryOrder?.status ?? null, packingStatus: sale.deliveryOrder?.packingStatus ?? null,
      };
    })
    .sort((a, b) => a.verifiedAt.localeCompare(b.verifiedAt));
}

export async function countShippable() {
  const verified = await confirmedRecent();
  if (!verified.size) return 0;
  return prisma.salesRecord.count({ where: { id: { in: Array.from(verified.keys()) }, ...liveSale, ...openDo } });
}

// ---------- Belum dibayar (Admin & Owner) ----------

const UNPAID_DAYS = 7;

export type UnpaidRow = {
  saleId: string; transactionNumber: string | null; customerName: string; approvalStatus: string; expected: number; at: string; dayKey: string;
  /** Bukti bayar terakhir yang diunggah Admin, bila ada. */
  proof: { id: string; url: string; status: string; uploadedByName: string | null; uploadedAt: string; reviewedByName: string | null } | null;
};

/** Nota TF/QRIS (termasuk draft) 7 hari terakhir yang belum cocok dengan uang masuk bank. */
export async function listUnpaid(): Promise<UnpaidRow[]> {
  const since = new Date(Date.now() - UNPAID_DAYS * 86_400_000);
  const [rows, paid] = await Promise.all([
    prisma.salesRecord.findMany({
      where: {
        approvalStatus: { in: ["approved", "pending_approval", "draft"] },
        isTestTransaction: false,
        OR: [{ transactionAt: { gte: since } }, { transactionAt: null, createdAt: { gte: since } }],
      },
      select: { id: true, transactionNumber: true, customerName: true, approvalStatus: true, paymentMethod: true, total: true, initialPaymentAmount: true, initialPaymentMethod: true, paymentSplits: true, transactionAt: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 1000,
    }),
    prisma.bankNotification.findMany({ where: { status: "cocok", salesRecordId: { not: null }, postedAt: { gte: new Date(since.getTime() - 86_400_000) } }, select: { salesRecordId: true } }),
  ]);
  const paidIds = new Set(paid.map((p) => p.salesRecordId));
  const proofs = await prisma.paymentProof.findMany({ where: { salesRecordId: { in: rows.map((r) => r.id) } }, orderBy: { uploadedAt: "desc" } });
  const proofBySale = new Map<string, (typeof proofs)[number]>();
  for (const p of proofs) if (!proofBySale.has(p.salesRecordId)) proofBySale.set(p.salesRecordId, p);
  const out: UnpaidRow[] = [];
  for (const r of rows) {
    const proof = proofBySale.get(r.id);
    if (paidIds.has(r.id) || proof?.status === "disetujui") continue;
    const expected = expectedTransferAmount({
      id: r.id, paymentMethod: r.paymentMethod, total: num(r.total), initialPaymentAmount: num(r.initialPaymentAmount),
      initialPaymentMethod: r.initialPaymentMethod, paymentSplits: r.paymentSplits, at: r.transactionAt ?? r.createdAt,
    });
    if (!expected) continue;
    const at = r.transactionAt ?? r.createdAt;
    out.push({ saleId: r.id, transactionNumber: r.transactionNumber, customerName: r.customerName, approvalStatus: r.approvalStatus, expected, at: at.toISOString(), dayKey: new Date(at.getTime() + 7 * 3600_000).toISOString().slice(0, 10),
      proof: proof ? { id: proof.id, url: proof.url, status: proof.status, uploadedByName: proof.uploadedByName, uploadedAt: proof.uploadedAt.toISOString(), reviewedByName: proof.reviewedByName } : null });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

// ---------- Bukti bayar manual (Admin unggah, Owner setujui) ----------

/** Admin mengunggah bukti bayar untuk nota yang belum terdeteksi dari notifikasi bank. */
export async function uploadPaymentProof(saleIds: string[], url: string, actor: Actor) {
  const sales = await prisma.salesRecord.findMany({
    where: { id: { in: saleIds }, ...liveSale },
    select: { id: true, paymentMethod: true, total: true, initialPaymentAmount: true, initialPaymentMethod: true, paymentSplits: true, transactionAt: true, createdAt: true },
  });
  if (sales.length !== saleIds.length) throw new BankNotificationError("Nota tidak ditemukan atau sudah dibatalkan.", 404);
  const paid = await verifiedSaleIds(saleIds);
  if (paid.size) throw new BankNotificationError("Nota ini sudah tercatat dibayar.", 409);
  await prisma.paymentProof.updateMany({ where: { salesRecordId: { in: saleIds }, status: "menunggu" }, data: { status: "diganti" } });
  await prisma.paymentProof.createMany({
    data: sales.map((r) => ({
      salesRecordId: r.id, url, uploadedById: actor.id, uploadedByName: actor.name,
      amount: expectedTransferAmount({ id: r.id, paymentMethod: r.paymentMethod, total: num(r.total), initialPaymentAmount: num(r.initialPaymentAmount), initialPaymentMethod: r.initialPaymentMethod, paymentSplits: r.paymentSplits, at: r.transactionAt ?? r.createdAt }) ?? num(r.total),
    })),
  });
  void import("@/lib/push/notify").then((m) => m.notifyPaymentProofUploaded(saleIds)).catch(() => undefined);
}

/** Owner menyetujui atau menolak bukti bayar. Setuju = sudah dibayar dan dikonfirmasi; draft ikut dipublish. */
export async function reviewPaymentProof(saleIds: string[], approve: boolean, actor: Actor) {
  const pending = await prisma.paymentProof.findMany({ where: { salesRecordId: { in: saleIds }, status: "menunggu" }, select: { id: true, salesRecordId: true } });
  if (!pending.length) throw new BankNotificationError("Tidak ada bukti bayar yang menunggu.", 404);
  const ids = pending.map((p) => p.salesRecordId);
  if (approve) {
    const drafts = await prisma.salesRecord.findMany({ where: { id: { in: ids }, approvalStatus: "draft" }, select: { id: true } });
    if (drafts.length) {
      const { publishDraftSale } = await import("@/lib/sales/publishDraft");
      for (const d of drafts) await publishDraftSale(d.id);
    }
  }
  await prisma.paymentProof.updateMany({
    where: { id: { in: pending.map((p) => p.id) } },
    data: { status: approve ? "disetujui" : "ditolak", reviewedByName: actor.name, reviewedAt: new Date() },
  });
  if (approve) void import("@/lib/push/notify").then((m) => m.notifyReadyToShip(ids)).catch(() => undefined);
  return { count: pending.length };
}
