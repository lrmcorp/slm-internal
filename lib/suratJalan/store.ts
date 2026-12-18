import "server-only";
import { prisma } from "@/lib/db/prisma";
import { uploadReceipt } from "@/lib/opencloud/storage";
import { readSuratJalanPhoto, type SuratJalanItem } from "@/lib/suratJalan/extract";
import { findBestSale, MATCH_THRESHOLD, scoreSale, type CandidateSale } from "@/lib/suratJalan/match";

export type SuratJalanStatus = "cocok" | "perlu_cek" | "gagal_baca";

const dayKey = (value: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(value);
const shiftDay = (day: string, delta: number) => new Date(Date.parse(`${day}T00:00:00Z`) + delta * 86_400_000).toISOString().slice(0, 10);

/**
 * Penjualan dari hari surat jalan difoto sampai hari ini (WIB). Nota dari hari
 * sebelumnya tidak ditawarkan, karena barang toko bawah diambil di hari yang sama.
 */
export async function loadCandidateSales(fromDay: string, toDay: string = fromDay): Promise<CandidateSale[]> {
  const from = new Date(`${fromDay}T00:00:00+07:00`);
  const to = new Date(`${shiftDay(toDay < fromDay ? fromDay : toDay, 1)}T00:00:00+07:00`);
  const sales = await prisma.salesRecord.findMany({
    where: { saleDate: { gte: from, lt: to }, approvalStatus: { in: ["approved", "pending_approval"] } },
    take: 800,
    orderBy: { saleDate: "desc" },
    select: {
      id: true, transactionNumber: true, customerName: true, saleDate: true,
      items: { orderBy: { sortOrder: "asc" }, select: { productRef: true, quantity: true, unitSnapshot: true, manualProduct: true } }
    }
  });
  const codes = Array.from(new Set(sales.flatMap((sale) => sale.items.map((item) => item.productRef)).filter(Boolean)));
  const products = codes.length ? await prisma.inventoryProduct.findMany({ where: { sku: { in: codes } }, select: { sku: true, name: true } }) : [];
  const names = new Map(products.map((product) => [product.sku, product.name]));
  return sales.map((sale) => ({
    id: sale.id,
    transactionNumber: sale.transactionNumber,
    customerName: sale.customerName,
    saleDate: dayKey(sale.saleDate),
    items: sale.items.map((item) => {
      const manual = item.manualProduct && typeof item.manualProduct === "object" ? (item.manualProduct as Record<string, unknown>) : null;
      return {
        code: item.productRef,
        name: names.get(item.productRef) ?? (typeof manual?.name === "string" ? manual.name : null),
        quantity: Number(item.quantity),
        unit: item.unitSnapshot
      };
    })
  }));
}

async function takenSaleIds(exceptId?: string) {
  const rows = await prisma.suratJalanBawah.findMany({
    where: { matchedSaleId: { not: null }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { matchedSaleId: true },
    orderBy: { createdAt: "desc" },
    take: 5000
  });
  return new Set(rows.map((row) => row.matchedSaleId!).filter(Boolean));
}

export class SuratJalanError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

/** Simpan foto, baca dengan AI, lalu cocokkan ke penjualan. */
export async function createSuratJalan(file: File, user: { id: string; name: string }) {
  const bytes = Buffer.from(await file.arrayBuffer());
  const uploaded = await uploadReceipt(file);
  if (!uploaded.success) throw new SuratJalanError(uploaded.message || "Foto gagal disimpan.", 502);
  const reading = await readSuratJalanPhoto({ mimeType: file.type || "image/jpeg", data: bytes.toString("base64") });
  const base = { photoUrl: uploaded.data.url, uploadedById: user.id, uploadedByName: user.name };
  if (!reading.success || reading.data.items.length === 0) {
    return prisma.suratJalanBawah.create({ data: { ...base, status: "gagal_baca", items: [], matchNote: reading.success ? "Barang di foto tidak terbaca." : "AI gagal membaca foto." } });
  }
  const { notaNumber, notaDate, items, total } = reading.data;
  const refDate = dayKey(new Date());
  const best = findBestSale(items, await loadCandidateSales(refDate), refDate, await takenSaleIds());
  return prisma.suratJalanBawah.create({
    data: {
      ...base,
      notaNumber,
      notaDate,
      items,
      total,
      status: best && best.score >= MATCH_THRESHOLD ? "cocok" : "perlu_cek",
      matchedSaleId: best && best.score >= MATCH_THRESHOLD ? best.saleId : null,
      matchScore: best?.score ?? null,
      matchNote: best ? (best.score >= MATCH_THRESHOLD ? best.note : "Belum ada penjualan yang cocok.") : "Belum ada penjualan yang cocok."
    }
  });
}

export type SuratJalanRow = {
  id: string;
  photoUrl: string;
  status: SuratJalanStatus;
  notaNumber: string | null;
  notaDate: string | null;
  items: SuratJalanItem[];
  total: number | null;
  matchNote: string | null;
  confirmedByName: string | null;
  uploadedByName: string;
  createdAt: string;
  sale: { id: string; transactionNumber: string | null; customerName: string; saleDate: string } | null;
  /** Hanya untuk yang perlu dicek: penjualan termirip. */
  suggestions: (CandidateSale & { score: number })[];
};

export async function listSuratJalan(filter: SuratJalanStatus | "semua", take = 60, onlyId?: string): Promise<SuratJalanRow[]> {
  const rows = await prisma.suratJalanBawah.findMany({
    where: onlyId ? { id: onlyId } : filter === "semua" ? {} : filter === "perlu_cek" ? { status: { in: ["perlu_cek", "gagal_baca"] } } : { status: filter },
    orderBy: { createdAt: "desc" },
    take
  });
  const saleIds = rows.map((row) => row.matchedSaleId).filter((id): id is string => Boolean(id));
  const sales = saleIds.length
    ? await prisma.salesRecord.findMany({ where: { id: { in: saleIds } }, select: { id: true, transactionNumber: true, customerName: true, saleDate: true } })
    : [];
  const saleById = new Map(sales.map((sale) => [sale.id, { ...sale, saleDate: dayKey(sale.saleDate) }]));
  const needCheck = rows.filter((row) => row.status !== "cocok");
  const taken = needCheck.length ? await takenSaleIds() : new Set<string>();
  const candidatesByDay = new Map<string, Promise<CandidateSale[]>>();
  const suggestionsFor = async (row: (typeof rows)[number]) => {
    const refDate = dayKey(row.createdAt);
    if (!candidatesByDay.has(refDate)) candidatesByDay.set(refDate, loadCandidateSales(refDate, dayKey(new Date())).catch(() => []));
    const items = row.items as unknown as SuratJalanItem[];
    return (await candidatesByDay.get(refDate)!)
      .filter((sale) => !taken.has(sale.id))
      .map((sale) => ({ ...sale, score: Math.round(scoreSale(items, sale, refDate) * 100) / 100 }))
      .filter((sale) => sale.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
  };
  return Promise.all(rows.map(async (row) => ({
    id: row.id,
    photoUrl: row.photoUrl,
    status: row.status as SuratJalanStatus,
    notaNumber: row.notaNumber,
    notaDate: row.notaDate,
    items: row.items as unknown as SuratJalanItem[],
    total: row.total == null ? null : Number(row.total),
    matchNote: row.matchNote,
    confirmedByName: row.confirmedByName,
    uploadedByName: row.uploadedByName,
    createdAt: row.createdAt.toISOString(),
    sale: row.matchedSaleId ? saleById.get(row.matchedSaleId) ?? null : null,
    suggestions: row.status !== "cocok" && row.items && (row.items as unknown[]).length ? await suggestionsFor(row) : []
  })));
}

/** Pasangkan manual ke nomor nota penjualan, atau lepas pasangan (saleId null). */
export const WAITING_NOTE = "Menunggu penjualan dibuat. Pilih notanya setelah penjualan diinput.";

/** Jumlah surat jalan yang belum dipasangkan ke nota (untuk peringatan Admin). */
export async function countUnmatchedSuratJalan() {
  return prisma.suratJalanBawah.count({ where: { status: { not: "cocok" } } });
}

/** Penjualan sejak hari surat jalan difoto sampai hari ini yang belum punya surat jalan; cari nama customer, nomor nota, atau nama barang. */
export async function searchSalesForSuratJalan(query: string, exceptSuratJalanId?: string) {
  const today = dayKey(new Date());
  const row = exceptSuratJalanId ? await prisma.suratJalanBawah.findUnique({ where: { id: exceptSuratJalanId }, select: { createdAt: true } }) : null;
  const all = await loadCandidateSales(row ? dayKey(row.createdAt) : today, today).catch(() => []);
  const taken = await takenSaleIds(exceptSuratJalanId);
  const q = query.trim().toLowerCase();
  return all
    .filter((sale) => !taken.has(sale.id))
    .filter((sale) => !q || [sale.customerName, sale.transactionNumber ?? "", ...sale.items.map((item) => `${item.name ?? ""} ${item.code}`)].some((text) => text.toLowerCase().includes(q)))
    .sort((a, b) => b.saleDate.localeCompare(a.saleDate))
    .slice(0, 15);
}

export async function setSuratJalanMatch(id: string, input: { saleId?: string | null; transactionNumber?: string | null; waiting?: boolean }, user: { name: string }) {
  const row = await prisma.suratJalanBawah.findUnique({ where: { id } });
  if (!row) throw new SuratJalanError("Surat jalan tidak ditemukan.", 404);
  if (input.waiting) {
    return prisma.suratJalanBawah.update({
      where: { id },
      data: { matchedSaleId: null, status: row.items && (row.items as unknown[]).length ? "perlu_cek" : row.status, matchNote: WAITING_NOTE, confirmedAt: null, confirmedByName: null }
    });
  }
  let saleId = input.saleId ?? null;
  if (!saleId && input.transactionNumber?.trim()) {
    const sale = await prisma.salesRecord.findFirst({ where: { transactionNumber: { equals: input.transactionNumber.trim(), mode: "insensitive" } }, select: { id: true } });
    if (!sale) throw new SuratJalanError("Nomor nota penjualan tidak ditemukan.", 404);
    saleId = sale.id;
  }
  if (saleId) {
    const exists = await prisma.salesRecord.findUnique({ where: { id: saleId }, select: { id: true, saleDate: true } });
    if (!exists) throw new SuratJalanError("Penjualan tidak ditemukan.", 404);
    if (dayKey(exists.saleDate) < dayKey(row.createdAt)) throw new SuratJalanError("Nota ini dari hari sebelum surat jalan difoto. Pilih penjualan hari ini.", 422);
    if ((await takenSaleIds(id)).has(saleId)) throw new SuratJalanError("Nota penjualan ini sudah dipasangkan dengan surat jalan lain.", 409);
  }
  return prisma.suratJalanBawah.update({
    where: { id },
    data: saleId
      ? { matchedSaleId: saleId, status: "cocok", matchNote: "Dicocokkan manual.", confirmedAt: new Date(), confirmedByName: user.name }
      : { matchedSaleId: null, status: "perlu_cek", matchNote: "Pasangan dilepas.", confirmedAt: null, confirmedByName: null }
  });
}
