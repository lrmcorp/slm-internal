import "server-only";
import { createExpense } from "@/lib/api/expenses";
import { getCurrentUser } from "@/lib/auth/session";
import { CASH_WALK_IN_REKENING_ID, listBookkeepingTypes, rekeningForTipe } from "@/lib/business/masterData";
import { jakartaDateKey } from "@/lib/date/jakarta";
import { prisma } from "@/lib/db/prisma";
import { QUICK_EXPENSE_MARKER, QUICK_EXPENSE_MAX, isQuickExpensePurpose } from "@/lib/expenses/quickPurposes";

export class QuickExpenseError extends Error {}

/**
 * Pengeluaran kecil dari sales di lapangan: cukup keperluan dan nominal. Sisanya diisi sistem:
 * tanggal hari ini, tipe Walk In (atau tipe pertama), kas tunai, akun Beban Operasional Umum,
 * penerima = nama sales. Alur persetujuan sama dengan Input Pengeluaran biasa.
 */
export async function createQuickExpense(input: { purpose: unknown; amount: unknown }) {
  if (!isQuickExpensePurpose(input.purpose)) throw new QuickExpenseError("Pilih keperluan dari daftar.");
  const amount = Math.round(Number(input.amount));
  if (!Number.isFinite(amount) || amount <= 0) throw new QuickExpenseError("Isi nominal lebih dari 0.");
  if (amount > QUICK_EXPENSE_MAX) throw new QuickExpenseError(`Nominal maksimal Rp${QUICK_EXPENSE_MAX.toLocaleString("id-ID")}. Untuk yang lebih besar, minta Finance mencatatnya.`);

  const user = await getCurrentUser();
  const types = (await listBookkeepingTypes()).filter((tipe) => tipe.isActive);
  const tipe = types.find((item) => item.code.toUpperCase() === "W") ?? types[0];
  if (!tipe) throw new QuickExpenseError("Tipe pembukuan belum diatur. Hubungi Owner.");
  const rekenings = await rekeningForTipe(tipe.id);
  const cash = rekenings.find((item) => item.id === CASH_WALK_IN_REKENING_ID) ?? rekenings.find((item) => item.isCash) ?? rekenings[0];
  if (!cash) throw new QuickExpenseError("Kas untuk pengeluaran belum diatur. Hubungi Owner.");

  return createExpense({
    expenseDate: jakartaDateKey(),
    tipeId: tipe.id,
    tipeCodeSnapshot: tipe.code,
    tipeNameSnapshot: tipe.name,
    rekeningId: cash.id,
    rekeningNameSnapshot: cash.name,
    coaId: "6-1001",
    coaNameSnapshot: "Beban Operasional Umum",
    category: "Beban operasional",
    categoryCode: "operational_expense",
    salaryPaymentType: "EXPENSE",
    vendorName: user.name,
    description: `${QUICK_EXPENSE_MARKER}: ${input.purpose}`,
    amount,
    paymentMethod: "Cash",
    notes: `Diinput cepat oleh ${user.name}`
  });
}

/** Uang kecil yang diinput user ini, terbaru dulu (untuk daftar singkat di halaman). */
export async function listMyQuickExpenses(userId: string, take = 5) {
  const rows = await prisma.expenseRecord.findMany({
    where: { createdByUserId: userId, description: { startsWith: `${QUICK_EXPENSE_MARKER}:` } },
    orderBy: { createdAt: "desc" },
    take,
    select: { id: true, description: true, amount: true, approvalStatus: true, createdAt: true }
  }).catch(() => []);
  return rows.map((row) => ({
    id: row.id,
    purpose: row.description.slice(QUICK_EXPENSE_MARKER.length + 1).trim(),
    amount: Number(row.amount),
    approvalStatus: row.approvalStatus,
    createdAt: row.createdAt.toISOString()
  }));
}
