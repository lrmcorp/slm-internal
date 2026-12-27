/** Kebocoran uang/stok yang ditemukan saat audit; butuh PostgreSQL sungguhan (INVENTORY_TEST_DATABASE_URL). */
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/audit/store", () => ({ recordAudit: vi.fn() }));
const owner = vi.hoisted(() => ({ id: "audit-owner", name: "Owner Tes", role: "OWNER" as const }));
vi.mock("@/lib/auth/session", () => ({ getCurrentUser: vi.fn(async () => owner), getCurrentRole: vi.fn(async () => "OWNER") }));

import { prisma } from "@/lib/db/prisma";
import { ensureStandardAccounts, getAccountByCode } from "@/lib/accounting/accountStore";
import { createManualJournalEntry, postJournalEntry, reverseJournalEntry } from "@/lib/accounting/journalStore";
import { getTrialBalance } from "@/lib/accounting/ledgerStore";
import { getBalanceSheet } from "@/lib/reports/financialStatements";
import { depositSavings, withdrawSavings } from "@/lib/sdm/savingsStore";
import { recordLoanRepayment } from "@/lib/sdm/loanStore";
import { createPurchaseInvoice, createPurchaseOrder, createPurchaseReceipt, createSupplier, postPurchaseInvoice, updatePurchaseOrderStatus } from "@/lib/purchasing/purchasingStore";
import { createPurchasePayment } from "@/lib/purchasing/paymentStore";
import { cancelRequest } from "@/lib/tokoBawah/store";
import * as inventory from "@/lib/inventory/service";

const suite = process.env.INVENTORY_TEST_DATABASE_URL ? describe : describe.skip;
const tag = Date.now().toString(36);
const today = new Date().toISOString().slice(0, 10);
const settled = async (jobs: Promise<unknown>[]) => (await Promise.allSettled(jobs)).filter((r) => r.status === "fulfilled").length;

suite("temuan audit (postgres)", { timeout: 40000 }, () => {
  let rekeningId: string;
  let employeeId: string;

  beforeAll(async () => {
    await ensureStandardAccounts();
    const cash = (await getAccountByCode("1-1001"))!;
    rekeningId = (await prisma.rekeningAccount.create({ data: { id: `rek-${tag}`, name: "Kas Audit", bankName: "BCA", accountNumber: tag, currency: "IDR", openingBalanceValas: 0, openingRate: 1, accountId: cash.id, isActive: true } })).id;
    employeeId = (await prisma.employee.create({ data: { name: `Karyawan ${tag}`, position: "Staf", department: "Toko" } })).id;
  });

  async function purchaseOrder() {
    const supplier = await createSupplier({ code: `S-${tag}-${Math.random().toString(36).slice(2, 7)}`, name: "Supplier Audit", country: "ID", currency: "IDR", paymentTermsDays: 30, isActive: true }, owner);
    const po = await createPurchaseOrder({ supplierId: supplier!.id, orderDate: today, currency: "IDR", exchangeRate: 1, items: [{ itemCode: `X-${tag}`, itemName: "Barang", unit: "PCS", quantity: 10, unitPriceOriginal: 1000 }] } as never, owner);
    return { supplier: supplier!, po: po! };
  }

  it("dua pembayaran supplier bersamaan hanya tercatat satu", async () => {
    const { supplier } = await purchaseOrder();
    const invoice = await createPurchaseInvoice({ supplierId: supplier.id, supplierInvoiceNumber: `I-${tag}`, invoiceDate: today, dueDate: today, currency: "IDR", exchangeRate: 1, subtotalOriginal: 10000, landedCosts: [] } as never, owner);
    await postPurchaseInvoice(invoice!.id, owner);
    const pay = () => createPurchasePayment({ purchaseInvoiceId: invoice!.id, supplierId: supplier.id, paymentDate: today, rekeningAccountId: rekeningId, currency: "IDR", amountPaidOriginal: 10000, paymentRate: 1 } as never, owner);
    expect(await settled([pay(), pay(), pay()])).toBe(1);
    const after = await prisma.purchaseInvoice.findUniqueOrThrow({ where: { id: invoice!.id }, include: { payments: true } });
    expect(after.payments).toHaveLength(1);
    expect(after.payments[0].journalEntryId).toBeTruthy();
    expect(Number(after.totalPaidOriginal)).toBe(10000);
    expect(after.status).toBe("PAID");
  });

  it("penerimaan PO tidak melebihi sisa, juga saat bersamaan, dan PO batal ditolak", async () => {
    const { po } = await purchaseOrder();
    const receive = (quantityReceived: number) => createPurchaseReceipt({ purchaseOrderId: po.id, receiptDate: today, items: [{ purchaseOrderItemId: po.items[0].id, quantityReceived }] } as never, { id: owner.id, name: owner.name } as never);
    await expect(receive(11)).rejects.toThrow(/melebihi sisa/);
    expect(await settled([receive(10), receive(10)])).toBe(1);
    const item = await prisma.purchaseOrderItem.findUniqueOrThrow({ where: { id: po.items[0].id } });
    expect(Number(item.receivedQuantity)).toBe(10);
    await expect(updatePurchaseOrderStatus(po.id, "APPROVED", owner)).rejects.toThrow(/tidak bisa diubah/);
    const other = await purchaseOrder();
    await updatePurchaseOrderStatus(other.po.id, "CANCELLED", owner);
    await expect(createPurchaseReceipt({ purchaseOrderId: other.po.id, receiptDate: today, items: [{ purchaseOrderItemId: other.po.items[0].id, quantityReceived: 1 }] } as never, owner as never)).rejects.toThrow(/dibatalkan/);
  });

  it("pelunasan kasbon bersamaan tidak melebihi sisa", async () => {
    const expense = await prisma.expenseRecord.create({ data: { id: `exp-${tag}`, expenseDate: new Date(), tipeId: "W", tipeCodeSnapshot: "W", tipeNameSnapshot: "W", rekeningId, rekeningNameSnapshot: "Kas", coaId: "1-1003", coaNameSnapshot: "Piutang Karyawan", category: "Kasbon", categoryCode: "employee_loan", vendorName: "x", description: "x", amount: 100000, paymentMethod: "Tunai", approvalStatus: "approved", createdByUserId: owner.id, createdByNameSnapshot: owner.name, createdByRoleSnapshot: "OWNER", createdAt: new Date() } });
    const loan = await prisma.employeeLoan.create({ data: { employeeId, expenseRecordId: expense.id, loanType: "KASBON", amount: 100000, remainingAmount: 100000, disbursedDate: new Date(), purpose: "tes" } });
    const repay = () => recordLoanRepayment({ loanId: loan.id, paymentDate: today, amount: 100000, paymentMethod: "CASH", rekeningId } as never, owner);
    expect(await settled([repay(), repay()])).toBe(1);
    const after = await prisma.employeeLoan.findUniqueOrThrow({ where: { id: loan.id }, include: { payments: true } });
    expect(after.payments).toHaveLength(1);
    expect(Number(after.remainingAmount)).toBe(0);
  });

  it("setoran simpanan bersamaan tidak hilang; potongan gaji mengurangi utang gaji", async () => {
    const deposit = (source: string) => depositSavings({ employeeId, transactionDate: today, amount: 50000, source, rekeningAccountId: null } as never, owner);
    expect(await settled([deposit("DIRECT_CASH"), deposit("DIRECT_CASH"), deposit("SALARY_DEDUCTION")])).toBe(3);
    const account = await prisma.employeeSavings.findUniqueOrThrow({ where: { employeeId }, include: { transactions: true } });
    expect(Number(account.balance)).toBe(150000);
    const deduction = account.transactions.find((t) => t.source === "SALARY_DEDUCTION")!;
    const lines = await prisma.journalLine.findMany({ where: { journalEntry: { sourceId: deduction.id } } });
    expect(lines.find((l) => Number(l.debit) > 0)?.accountCodeSnapshot).toBe("2-1002");
    const draw = () => withdrawSavings({ savingsAccountId: account.id, employeeId, transactionDate: today, amount: 150000, source: "DIRECT_CASH" } as never, owner);
    expect(await settled([draw(), draw()])).toBe(1);
  });

  it("neraca seimbang walau ada prive dan akun nonaktif yang punya jurnal", async () => {
    // Tanggal lama supaya angka tidak tercampur jurnal dari tes lain yang berjalan bersamaan.
    const longAgo = "2001-01-05";
    const cash = (await getAccountByCode("1-1001"))!;
    const before = await getBalanceSheet({ asOfDate: longAgo } as never);
    const prive = await prisma.account.create({ data: { code: `3-9${tag}`, name: "Prive Tes", category: "EQUITY", normalBalance: "DEBIT", isActive: true } as never });
    const old = await prisma.account.create({ data: { code: `6-9${tag}`, name: "Beban Lama Tes", category: "EXPENSE", normalBalance: "DEBIT", isActive: true } as never });
    for (const account of [prive, old]) {
      await createManualJournalEntry({ entryDate: longAgo, description: "tes audit", lines: [{ accountId: account.id, debit: 7000, credit: 0 }, { accountId: cash.id, debit: 0, credit: 7000 }] } as never, owner);
    }
    await prisma.account.update({ where: { id: old.id }, data: { isActive: false } });
    const after = await getBalanceSheet({ asOfDate: longAgo } as never);
    expect(after.equity.otherEquity - before.equity.otherEquity).toBe(-7000);
    expect(after.equity.totalEquity - before.equity.totalEquity).toBe(-14000);
    const trial = await getTrialBalance({} as never);
    expect(JSON.stringify(trial)).toContain(`6-9${tag}`);
  });

  it("jurnal yang diposting ulang setelah dibalik bisa dibalik lagi", async () => {
    const cash = (await getAccountByCode("1-1001"))!;
    const revenue = (await getAccountByCode("4-1001"))!;
    const post = () => postJournalEntry({ entryDate: today, sourceType: "SALES", sourceId: `sale-${tag}`, postingType: "INVOICE", description: "tes", lines: [{ accountId: cash.id, debit: 100, credit: 0 }, { accountId: revenue.id, debit: 0, credit: 100 }] } as never, owner);
    const first = await post();
    await reverseJournalEntry(first.id, owner, "revisi 1");
    await prisma.journalEntry.update({ where: { id: first.id }, data: { postingType: "INVOICE-LAMA" } });
    const second = await post();
    expect(second.id).not.toBe(first.id);
    await expect(reverseJournalEntry(second.id, owner, "revisi 2")).resolves.toBeTruthy();
  });

  it("barang masuk menutup stok minus dulu, tidak menjadi lapisan FIFO palsu", async () => {
    const sku = `NEG-${tag}`;
    const loc = await inventory.createLocation({ code: `N-${tag}`.toUpperCase(), name: "Gudang Minus", type: "WAREHOUSE", allowNegative: true, isDefault: false, isActive: true });
    await inventory.createProduct({ sku, name: "Minus", unit: "PCS", minimumStock: 0, costPrice: 1000, sellingPrice: 2000, isActive: true });
    await inventory.createAdjustment({ locationId: loc.id, reason: "stok minus", items: [{ sku, quantity: -5 }] } as never);
    await inventory.createStockIn({ locationId: loc.id, items: [{ sku, quantity: 8, unitCost: 1200 }] });
    const product = await prisma.inventoryProduct.findUniqueOrThrow({ where: { sku } });
    const layers = await prisma.inventoryCostLayer.findMany({ where: { productId: product.id } });
    expect(layers.reduce((sum, layer) => sum + Number(layer.remaining), 0)).toBe(3);
  });

  it("pesanan toko bawah dari nota yang dibatalkan tidak hidup lagi", async () => {
    const sale = await prisma.salesRecord.findFirst();
    if (!sale) return;
    const row = await prisma.tokoBawahRequest.create({ data: { salesRecordId: sale.id, productRef: `TB-${tag}`, productName: "x", saleQty: 1, requestedQty: 1, customerName: "x", status: "menunggu" } });
    await cancelRequest(row.id);
    expect((await prisma.tokoBawahRequest.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("diabaikan");
  });
});
