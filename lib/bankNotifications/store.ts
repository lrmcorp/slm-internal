import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { bankAppLabel, isAllowedBankPackage, parseBankNotification } from "@/lib/bankNotifications/parse";
import { MATCH_WINDOW_AFTER_MS, MATCH_WINDOW_BEFORE_MS, matchCandidates, type SaleForMatch } from "@/lib/bankNotifications/match";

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
    data: { name: name.trim().slice(0, 80) || "HP", tokenHash: hash(token), pairedAt: new Date(), createdById: actor.id, createdByName: actor.name },
  });
  return { id: device.id, name: device.name, token };
}

const PAIRING_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const PAIRING_MINUTES = 15;
const normalizeCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Owner: kode sekali pakai untuk HP penerima yang tidak login ke SLM. */
export async function createPairingCode(name: string, actor: Actor) {
  const bytes = randomBytes(10);
  const code = Array.from(bytes, (b) => PAIRING_ALPHABET[b % PAIRING_ALPHABET.length]).join("");
  const expiresAt = new Date(Date.now() + PAIRING_MINUTES * 60_000);
  await prisma.bankNotificationDevice.create({
    data: { name: name.trim().slice(0, 80) || "HP", pairingCodeHash: hash(code), pairingExpiresAt: expiresAt, createdById: actor.id, createdByName: actor.name },
  });
  return { code: `${code.slice(0, 5)}-${code.slice(5)}`, expiresAt: expiresAt.toISOString() };
}

/** HP penerima menukar kode dengan token. Kode langsung hangus setelah dipakai. */
export async function redeemPairingCode(code: string) {
  const clean = normalizeCode(code);
  if (clean.length !== 10) throw new BankNotificationError("Kode harus 10 huruf/angka.", 400);
  const device = await prisma.bankNotificationDevice.findFirst({
    where: { pairingCodeHash: hash(clean), revokedAt: null, pairedAt: null, pairingExpiresAt: { gt: new Date() } },
  });
  if (!device) throw new BankNotificationError("Kode salah, sudah dipakai, atau sudah lewat 15 menit. Buat kode baru di halaman Uang Masuk Bank.", 404);
  const token = randomBytes(32).toString("base64url");
  const claimed = await prisma.bankNotificationDevice.updateMany({
    where: { id: device.id, pairedAt: null },
    data: { tokenHash: hash(token), pairingCodeHash: null, pairingExpiresAt: null, pairedAt: new Date() },
  });
  if (!claimed.count) throw new BankNotificationError("Kode sudah dipakai.", 409);
  return { name: device.name, token };
}

export async function listDevices() {
  return prisma.bankNotificationDevice.findMany({
    where: { revokedAt: null, OR: [{ pairedAt: { not: null } }, { pairingExpiresAt: { gt: new Date() } }] },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, createdByName: true, createdAt: true, lastSeenAt: true, pairedAt: true, pairingExpiresAt: true },
  });
}

export async function revokeDevice(id: string) {
  const result = await prisma.bankNotificationDevice.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
  if (!result.count) throw new BankNotificationError("HP tidak ditemukan atau sudah dicabut.", 404);
}

export async function deviceForToken(token: string | null) {
  if (!token || token.length < 20) return null;
  return prisma.bankNotificationDevice.findFirst({ where: { tokenHash: hash(token), revokedAt: null, pairedAt: { not: null } } });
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
  if (parsed.direction === "keluar") return { stored: false as const, reason: "uang keluar" };

  const recent = await prisma.bankNotification.count({ where: { deviceId, createdAt: { gt: new Date(Date.now() - 3600_000) } } });
  if (recent >= MAX_PER_HOUR) throw new BankNotificationError("Terlalu banyak notifikasi dari HP ini dalam satu jam.", 429);

  const postedAt = Number.isNaN(input.postedAt.getTime()) ? new Date() : input.postedAt;
  const dedupeKey = hash(`${input.packageName}|${postedAt.getTime()}|${input.title ?? ""}|${input.text ?? ""}`);
  if (await prisma.bankNotification.findUnique({ where: { dedupeKey }, select: { id: true } })) return { stored: false as const, reason: "sudah diterima" };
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
      approvalStatus: { in: ["approved", "pending_approval"] },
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
  return sure ? "cocok" : "perlu_dicek";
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
