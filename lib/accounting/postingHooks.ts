import "server-only";
import { cashAccountForRekening } from "@/lib/accounting/rekeningLedger";
import { prisma } from "@/lib/db/prisma";
import { postJournalEntry, reverseJournalEntry } from "@/lib/accounting/journalStore";
import { getAccountByCode, ensureStandardAccounts } from "@/lib/accounting/accountStore";
import type { Role } from "@/lib/auth/roles";
import { expenseDebitAccountCode } from "@/lib/expenses/coa";
import { ACCOUNT_ROLES, accountForRole, type AccountRole } from "@/lib/accounting/accountRoles";
import { createAssetFromExpense, DEFAULT_POLICY, getFixedAssetPolicy } from "@/lib/accounting/fixedAssets";

const ROLE_BY_CODE = new Map(Object.entries(ACCOUNT_ROLES).map(([role, def]) => [def.code, role as AccountRole]));

/**
 * Otomatis mem-posting jurnal untuk Pengeluaran yang disetujui (Approved).
 * Aturan sesuai Section E build prompt:
 * - Beban Operasional: Debit Beban (6-1001) vs Kredit Kas & Bank (1-1001)
 * - Kasbon: Debit Piutang Karyawan (1-1003) vs Kredit Kas & Bank (1-1001)
 * - Uang Muka: Debit Uang Muka Operasional (1-1002) vs Kredit Kas & Bank (1-1001)
 * - Gaji: Debit Beban Gaji (6-1002) vs Kredit Kas & Bank (1-1001)
 */
/** Akun debit pengeluaran menurut kategori; dipakai saat posting dan pratinjau rekonsiliasi. */
export function expenseDebitAccountFor(
  expense: { categoryCode?: string | null; coaId?: string | null; salaryPaymentType?: string | null; amount?: unknown },
  options: { capitalizationThreshold?: number } = {}
) {
  // Tujuan pembelian menentukan akun; pengguna tidak memilih debit/kredit.
  if (expense.categoryCode === "goods_purchase") return ACCOUNT_ROLES.GOODS_RECEIVED_PAYABLE.code;
  if (expense.categoryCode === "purchase_advance") return ACCOUNT_ROLES.PURCHASE_ADVANCE.code;
  if (expense.categoryCode === "consignment_payment") return ACCOUNT_ROLES.CONSIGNMENT_PAYABLE.code;
  if (expense.categoryCode === "supplies") return ACCOUNT_ROLES.SUPPLIES_EXPENSE.code;
  if (expense.categoryCode === "equipment") {
    const threshold = options.capitalizationThreshold ?? DEFAULT_POLICY.capitalizationThreshold;
    return Number(expense.amount) >= threshold ? ACCOUNT_ROLES.EQUIPMENT.code : ACCOUNT_ROLES.SUPPLIES_EXPENSE.code;
  }
  if (expense.categoryCode === "employee_loan") return "1-1003";
  if (expense.categoryCode === "operational_advance") return "1-1002";
  if (expense.categoryCode === "salary") {
    const payable = expense.coaId?.includes("2-1002") || expense.salaryPaymentType === "PAYABLE";
    return payable ? "2-1002" : "6-1002";
  }
  return expenseDebitAccountCode(expense.coaId);
}

export async function postExpenseJournal(
  expenseId: string,
  actor?: { id: string; name: string; role: Role }
) {
  await ensureStandardAccounts();

  const expense = await prisma.expenseRecord.findUnique({
    where: { id: expenseId },
    include: {
      employee: true
    }
  });

  if (!expense) throw new Error("Data pengeluaran tidak ditemukan.");
  if (expense.approvalStatus !== "approved") {
    // Hanya pengeluaran yang approved yang dijurnal resmi
    return null;
  }

  const effectiveActor = actor || {
    id: expense.createdByUserId,
    name: expense.createdByNameSnapshot,
    role: expense.createdByRoleSnapshot || ("FINANCE" as Role)
  };

  const amount = Number(expense.amount);
  if (amount <= 0) return null;

  // Akun kas/bank rekening yang dipakai membayar (Kas & Bank umum bila rekening tidak dikenal).
  const cashAccount = await cashAccountForRekening(expense.rekeningId);

  const policy = await getFixedAssetPolicy();
  const debitAccountCode = expenseDebitAccountFor(expense, { capitalizationThreshold: policy.capitalizationThreshold });
  let description = expense.description || `Pengeluaran ${expense.tipeCodeSnapshot || ""}`;

  if (expense.categoryCode === "employee_loan") {
    description = `Pencairan Kasbon: ${expense.employee?.name || expense.vendorName || "Karyawan"} - ${expense.purpose || expense.description || ""}`;
  } else if (expense.categoryCode === "operational_advance") {
    description = `Pencairan Uang Muka Operasional: ${expense.employee?.name || expense.vendorName || "Karyawan"} - ${expense.purpose || expense.description || ""}`;
  } else if (expense.categoryCode === "salary") {
    description = debitAccountCode === "2-1002"
      ? `Pelunasan Utang Gaji: ${expense.employee?.name || expense.vendorName || "Karyawan"} Periode ${expense.salaryPeriod || ""}`
      : `Pembayaran Gaji: ${expense.employee?.name || expense.vendorName || "Karyawan"} Periode ${expense.salaryPeriod || ""}`;
  }

  const role = ROLE_BY_CODE.get(debitAccountCode);
  const debitAccount = role ? await accountForRole(role) : await getAccountByCode(debitAccountCode);
  if (!debitAccount) throw new Error(`Akun perkiraan (${debitAccountCode}) tidak ditemukan.`);

  const journal = await postJournalEntry(
    {
      entryDate: expense.expenseDate,
      sourceType: "EXPENSE",
      sourceId: expense.id,
      postingType: "DISBURSEMENT",
      tipeId: expense.tipeId,
      tipeCodeSnapshot: expense.tipeCodeSnapshot,
      description: description.trim(),
      attachmentUrl: expense.attachmentUrl,
      lines: [
        {
          accountId: debitAccount.id,
          accountCodeSnapshot: debitAccount.code,
          accountNameSnapshot: debitAccount.name,
          debit: amount,
          credit: 0,
          memo: description
        },
        {
          accountId: cashAccount.id,
          accountCodeSnapshot: cashAccount.code,
          accountNameSnapshot: cashAccount.name,
          debit: 0,
          credit: amount,
          memo: `Rekening: ${expense.rekeningNameSnapshot || "Kas/Bank"}`
        }
      ]
    },
    effectiveActor
  );

  // Update expense record with posting status
  await prisma.expenseRecord.update({
    where: { id: expense.id },
    data: {
      postingStatus: "posted",
      journalEntryId: journal.id
    }
  });

  if (debitAccountCode === ACCOUNT_ROLES.EQUIPMENT.code) {
    await createAssetFromExpense(expense);
  }

  return journal;
}

/**
 * Reversal jurnal pengeluaran saat dibatalkan atau ditolak (Rejected)
 */
export async function reverseExpenseJournal(
  expenseId: string,
  reason: string,
  actor: { id: string; name: string; role: Role }
) {
  const expense = await prisma.expenseRecord.findUnique({
    where: { id: expenseId }
  });
  if (!expense || !expense.journalEntryId) return null;

  // Jurnal yang sudah dibalik manual dari menu Akuntansi tidak dibalik lagi.
  const journal = await prisma.journalEntry.findUnique({ where: { id: expense.journalEntryId }, select: { status: true } });
  const reversal = !journal || journal.status === "POSTED" ? await reverseJournalEntry(expense.journalEntryId, actor, reason) : null;

  await prisma.expenseRecord.update({
    where: { id: expense.id },
    data: {
      postingStatus: "reversed"
    }
  });

  return reversal;
}

/** Pengeluaran diedit: jurnal lama dibalik lalu diposting ulang sesuai isi terbaru. */
export async function repostExpenseJournal(expenseId: string, reason: string, actor: { id: string; name: string; role: Role }) {
  const expense = await prisma.expenseRecord.findUnique({ where: { id: expenseId }, select: { journalEntryId: true } });
  if (expense?.journalEntryId) {
    await reverseExpenseJournal(expenseId, reason, actor);
    await prisma.journalEntry.updateMany({ where: { id: expense.journalEntryId }, data: { sourceId: `${expenseId}:sebelum-edit-${Date.now()}` } });
    // "unposted" membuatnya muncul di daftar rekonsiliasi bila posting ulang di bawah gagal.
    await prisma.expenseRecord.update({ where: { id: expenseId }, data: { postingStatus: "unposted", journalEntryId: null } });
  }
  return postExpenseJournal(expenseId, actor);
}

/**
 * Otomatis mem-posting jurnal untuk Pelunasan Kasbon (Repayment).
 * - Transfer / Cash: Debit Kas & Bank (1-1001) vs Kredit Piutang Karyawan (1-1003)
 * - Potong Gaji: Debit Utang Gaji (2-1002) vs Kredit Piutang Karyawan (1-1003)
 */
export async function postRepaymentJournal(
  paymentId: string,
  actor?: { id: string; name: string; role: Role }
) {
  if (typeof prisma?.employeeLoanPayment?.findUnique !== "function") return null;
  await ensureStandardAccounts();

  const payment = await prisma.employeeLoanPayment.findUnique({
    where: { id: paymentId },
    include: {
      employee: true,
      loan: {
        include: { expenseRecord: true }
      }
    }
  });

  if (!payment) throw new Error("Data pelunasan kasbon tidak ditemukan.");

  const effectiveActor = actor || {
    id: payment.createdByUserId,
    name: payment.createdByNameSnapshot,
    role: "FINANCE" as Role
  };

  const amount = Number(payment.amount);
  if (amount <= 0) return null;

  const piutangAccount = await getAccountByCode("1-1003");
  if (!piutangAccount) throw new Error("Akun perkiraan Piutang Karyawan (1-1003) tidak ditemukan.");

  let debitAccount;
  if (payment.paymentMethod === "POTONG_GAJI") {
    const debitAccountCode = "2-1002"; // Utang Gaji
    const role = ROLE_BY_CODE.get(debitAccountCode);
    debitAccount = role ? await accountForRole(role) : await getAccountByCode(debitAccountCode);
    if (!debitAccount) throw new Error(`Akun perkiraan (${debitAccountCode}) tidak ditemukan.`);
  } else {
    // Uang pelunasan masuk ke rekening penerima.
    debitAccount = await cashAccountForRekening(payment.rekeningId);
  }

  const desc = `Pelunasan Kasbon ${payment.employee.name} via ${payment.paymentMethod}${payment.payrollReference ? ` (${payment.payrollReference})` : ""}`;

  return postJournalEntry(
    {
      entryDate: payment.paymentDate,
      sourceType: "LOAN_REPAYMENT",
      sourceId: payment.id,
      postingType: "REPAYMENT",
      tipeId: payment.loan.expenseRecord?.tipeId || null,
      tipeCodeSnapshot: payment.loan.expenseRecord?.tipeCodeSnapshot || null,
      description: desc,
      attachmentUrl: payment.attachmentUrl,
      lines: [
        {
          accountId: debitAccount.id,
          accountCodeSnapshot: debitAccount.code,
          accountNameSnapshot: debitAccount.name,
          debit: amount,
          credit: 0,
          memo: payment.paymentMethod === "POTONG_GAJI" ? "Dipotong dari Utang Gaji karyawan" : `Penerimaan kas/bank: ${payment.rekeningNameSnapshot || ""}`
        },
        {
          accountId: piutangAccount.id,
          accountCodeSnapshot: piutangAccount.code,
          accountNameSnapshot: piutangAccount.name,
          debit: 0,
          credit: amount,
          memo: `Pelunasan piutang kasbon ${payment.employee.name}`
        }
      ]
    },
    effectiveActor
  );
}

/**
 * Otomatis mem-posting jurnal untuk Pertanggungjawaban Uang Muka (Settlement).
 * - Debit Beban Operasional Riil (6-1001) sebesar actualExpenseAmount
 * - Debit Kas & Bank (1-1001) sebesar refundAmount (jika ada pengembalian sisa kas)
 * - Kredit Uang Muka Operasional (1-1002) sebesar uang muka asal
 * - Jika riil > uang muka, kelebihan biaya menjadi utang reimburse ke karyawan (2-1001 Utang Usaha / Beban Terutang)
 */
export async function postSettlementJournal(
  settlementId: string,
  actor?: { id: string; name: string; role: Role }
) {
  if (typeof prisma?.operationalAdvanceSettlement?.findUnique !== "function") return null;
  await ensureStandardAccounts();

  const settlement = await prisma.operationalAdvanceSettlement.findUnique({
    where: { id: settlementId },
    include: {
      loan: {
        include: {
          employee: true,
          expenseRecord: true
        }
      }
    }
  });

  if (!settlement) throw new Error("Data pertanggungjawaban uang muka tidak ditemukan.");

  const effectiveActor = actor || {
    id: settlement.createdByUserId,
    name: settlement.createdByNameSnapshot,
    role: "FINANCE" as Role
  };

  const actualExpense = Number(settlement.actualExpenseAmount);
  const refundAmount = Number(settlement.refundAmount);
  const originalLoanAmount = Number(settlement.loan.amount);

  const uangMukaAccount = await getAccountByCode("1-1002");
  if (!uangMukaAccount) throw new Error("Akun perkiraan Uang Muka Operasional (1-1002) tidak ditemukan.");

  const expenseAccount = await getAccountByCode("6-1001");
  if (!expenseAccount) throw new Error("Akun perkiraan Beban Operasional Umum (6-1001) tidak ditemukan.");

  const cashAccount = await cashAccountForRekening(settlement.refundRekeningId);

  const lines = [];

  // 1. Beban riil yang dilaporkan
  lines.push({
    accountId: expenseAccount.id,
    accountCodeSnapshot: expenseAccount.code,
    accountNameSnapshot: expenseAccount.name,
    debit: actualExpense,
    credit: 0,
    memo: `Realisasi biaya dinas nota riil: ${settlement.loan.employee.name}`
  });

  // 2. Jika ada sisa kas yang dikembalikan oleh karyawan
  if (refundAmount > 0) {
    lines.push({
      accountId: cashAccount.id,
      accountCodeSnapshot: cashAccount.code,
      accountNameSnapshot: cashAccount.name,
      debit: refundAmount,
      credit: 0,
      memo: `Setoran kembali sisa uang muka ke ${settlement.refundRekeningSnapshot || "Kas/Bank"}`
    });
  }

  // 3. Kredit Uang Muka Operasional sebesar nilai uang muka asal
  lines.push({
    accountId: uangMukaAccount.id,
    accountCodeSnapshot: uangMukaAccount.code,
    accountNameSnapshot: uangMukaAccount.name,
    debit: 0,
    credit: originalLoanAmount,
    memo: `Penyelesaian uang muka asal ${settlement.loan.employee.name}`
  });

  // 4. Jika biaya riil melebihi uang muka asal (perusahaan berutang reimburse ke karyawan)
  if (actualExpense > originalLoanAmount) {
    const deficit = actualExpense - originalLoanAmount;
    const utangReimburseAccount = (await getAccountByCode("2-1001")) || (await getAccountByCode("2-1002"));
    if (utangReimburseAccount) {
      lines.push({
        accountId: utangReimburseAccount.id,
        accountCodeSnapshot: utangReimburseAccount.code,
        accountNameSnapshot: utangReimburseAccount.name,
        debit: 0,
        credit: deficit,
        memo: `Kewajiban reimburse talangan karyawan ${settlement.loan.employee.name}`
      });
    }
  }

  const desc = `Pertanggungjawaban Uang Muka: ${settlement.loan.employee.name} (${settlement.notes || "Selesai"})`;

  return postJournalEntry(
    {
      entryDate: settlement.settlementDate,
      sourceType: "ADVANCE_SETTLEMENT",
      sourceId: settlement.id,
      postingType: "SETTLEMENT",
      tipeId: settlement.loan.expenseRecord?.tipeId || null,
      tipeCodeSnapshot: settlement.loan.expenseRecord?.tipeCodeSnapshot || null,
      description: desc,
      attachmentUrl: settlement.attachmentUrl,
      lines
    },
    effectiveActor
  );
}
