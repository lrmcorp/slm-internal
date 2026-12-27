import "server-only";
import { prisma } from "@/lib/db/prisma";
import type { SalesRecord } from "@prisma/client";
import { postJournalEntry, reverseJournalEntry, type JournalLineInput } from "@/lib/accounting/journalStore";
import { getAccountByCode, ensureStandardAccounts } from "@/lib/accounting/accountStore";
import { assertPeriodOpen } from "@/lib/accounting/periodStore";
import type { Role } from "@/lib/auth/roles";
import { parsePaymentSplits } from "@/lib/sales/payments";
import { reverseStaleCogsJournal, saleStockCost } from "@/lib/accounting/inventoryPosting";
import { isNonPkpOn } from "@/lib/accounting/taxStatus";
import { accountForRole } from "@/lib/accounting/accountRoles";

export interface SalesPostingActor {
  id: string;
  name: string;
  role: Role;
}

export interface SalesInvoiceJournalOptions {
  taxAmount?: number;
  taxRate?: number;
  isTaxInclusive?: boolean;
}

const MINIMUM_REAL_COST_THRESHOLD = 1000;

/**
 * Otomatis mem-posting jurnal pengakuan pendapatan & piutang saat penjualan disetujui (Approved).
 * Aturan Akuntansi:
 * - Penjualan Tunai/Transfer:
 *     Debit Kas & Bank (1-1001 / Rekening COA)
 *     Kredit Pendapatan Penjualan (4-1001) [sebesar DPP]
 *     Kredit Utang PPN Keluaran (2-1004) [sebesar PPN jika berlaku]
 * - Penjualan Tempo:
 *     Debit Kas & Bank (1-1001) [sebesar uang muka / DP yang dibayar langsung]
 *     Debit Piutang Usaha (1-1004) [sebesar sisa piutang tempo]
 *     Kredit Pendapatan Penjualan (4-1001) [sebesar DPP]
 *     Kredit Utang PPN Keluaran (2-1004) [sebesar PPN jika berlaku]
 */
export async function postSalesInvoiceJournal(
  saleOrId: string | SalesRecord,
  actor?: SalesPostingActor,
  options?: SalesInvoiceJournalOptions
) {
  await ensureStandardAccounts();

  const id = typeof saleOrId === "string" ? saleOrId : (saleOrId as any).id;
  const sale =
    typeof saleOrId === "object" && "items" in saleOrId && Array.isArray((saleOrId as any).items)
      ? (saleOrId as any)
      : await prisma.salesRecord.findUnique({
          where: { id },
          include: {
            items: true
          }
        });

  if (!sale) throw new Error("Data penjualan tidak ditemukan.");
  if (sale.approvalStatus !== "approved") {
    // Hanya penjualan berstatus approved yang dijurnal resmi
    return null;
  }

  await assertPeriodOpen(sale.saleDate);

  const effectiveActor: SalesPostingActor = actor || {
    id: sale.createdByUserId,
    name: sale.createdByNameSnapshot,
    role: (sale.createdByRoleSnapshot as Role) || "FINANCE"
  };

  const totalSale = Number(sale.total) || 0;
  if (totalSale <= 0) return null;

  // Resolve COA Accounts
  const revenueAccount = await getAccountByCode("4-1001");
  if (!revenueAccount) throw new Error("Akun Pendapatan Penjualan (4-1001) tidak ditemukan.");

  const receivableAccount = await getAccountByCode("1-1004");
  if (!receivableAccount) throw new Error("Akun Piutang Usaha (1-1004) tidak ditemukan.");

  const ppnAccount = await getAccountByCode("2-1004");

  const defaultCashAccount = await getAccountByCode("1-1001");
  if (!defaultCashAccount) throw new Error("Akun Kas & Bank (1-1001) tidak ditemukan.");

  // Resolve rekening penerima pembayaran
  let bankAccount = defaultCashAccount;
  if (sale.rekeningId) {
    const rek = await prisma.rekeningAccount.findUnique({
      where: { id: sale.rekeningId },
      include: { account: true }
    });
    if (rek?.account) {
      bankAccount = rek.account;
    }
  }

  // Resolve PPN Keluaran jika transaksi memiliki pajak
  let taxAmount = 0;
  if (options?.taxAmount !== undefined && options.taxAmount > 0) {
    taxAmount = Math.round(options.taxAmount);
  } else if (options?.taxRate !== undefined && options.taxRate > 0) {
    if (options.isTaxInclusive !== false) {
      const dpp = Math.round(totalSale / (1 + options.taxRate));
      taxAmount = totalSale - dpp;
    } else {
      taxAmount = Math.round(totalSale * options.taxRate);
    }
  } else if (sale.integrationMetadata && typeof sale.integrationMetadata === "object") {
    const meta = sale.integrationMetadata as Record<string, unknown>;
    if (typeof meta.taxAmount === "number" && meta.taxAmount > 0) {
      taxAmount = Math.round(meta.taxAmount);
    } else if (typeof meta.tax === "number" && meta.tax > 0) {
      taxAmount = Math.round(meta.tax);
    } else if (meta.payload && typeof meta.payload === "object") {
      const payloadInvoice = (meta.payload as Record<string, unknown>).invoice as Record<string, unknown> | undefined;
      if (payloadInvoice && typeof payloadInvoice.tax === "number" && payloadInvoice.tax > 0) {
        taxAmount = Math.round(payloadInvoice.tax);
      }
    }
  } else if (sale.notes) {
    const rpMatch = sale.notes.match(/\[PPN:\s*Rp\s*([\d\.]+)\]/i);
    if (rpMatch && rpMatch[1]) {
      const parsed = parseFloat(rpMatch[1].replace(/\./g, ""));
      if (parsed > 0) taxAmount = Math.round(parsed);
    } else {
      const pctMatch = sale.notes.match(/\[PPN:\s*([\d\.]+)%\]/i);
      if (pctMatch && pctMatch[1]) {
        const rate = parseFloat(pctMatch[1]) / 100;
        if (rate > 0) {
          const dpp = Math.round(totalSale / (1 + rate));
          taxAmount = totalSale - dpp;
        }
      }
    }
  }

  if (taxAmount >= totalSale) {
    taxAmount = 0; // Guard against abnormal tax
  }
  // Usaha Non-PKP tidak memungut PPN: seluruh nilai nota adalah pendapatan.
  if (taxAmount > 0 && (await isNonPkpOn(sale.saleDate))) taxAmount = 0;

  const dppAmount = totalSale - taxAmount;

  const lines: JournalLineInput[] = [];
  const paymentMethod = sale.paymentMethod?.toUpperCase();

  if (paymentMethod === "TEMPO") {
    const initialPaid = Number(sale.initialPaymentAmount) || 0;
    const remainingReceivable = Math.max(0, totalSale - initialPaid);

    // 1. Debit Kas/Bank jika ada DP / pembayaran awal
    if (initialPaid > 0) {
      let dpAccount = defaultCashAccount;
      if (sale.initialPaymentRekeningId) {
        const dpRek = await prisma.rekeningAccount.findUnique({
          where: { id: sale.initialPaymentRekeningId },
          include: { account: true }
        });
        if (dpRek?.account) dpAccount = dpRek.account;
      }

      lines.push({
        accountId: dpAccount.id,
        accountCodeSnapshot: dpAccount.code,
        accountNameSnapshot: dpAccount.name,
        debit: initialPaid,
        credit: 0,
        memo: `DP Penjualan Tempo: ${sale.customerName} (${sale.transactionNumber || sale.id})`
      });
    }

    // 2. Debit Piutang Usaha untuk sisa tagihan tempo
    if (remainingReceivable > 0) {
      lines.push({
        accountId: receivableAccount.id,
        accountCodeSnapshot: receivableAccount.code,
        accountNameSnapshot: receivableAccount.name,
        debit: remainingReceivable,
        credit: 0,
        memo: `Piutang Usaha Tempo: ${sale.customerName} (${sale.transactionNumber || sale.id})`
      });
    }

    // 3. Kredit Pendapatan Penjualan (DPP)
    lines.push({
      accountId: revenueAccount.id,
      accountCodeSnapshot: revenueAccount.code,
      accountNameSnapshot: revenueAccount.name,
      debit: 0,
      credit: dppAmount,
      memo: taxAmount > 0
        ? `Pendapatan Penjualan DPP: ${sale.customerName} (${sale.transactionNumber || sale.id})`
        : `Pendapatan Penjualan Tempo: ${sale.customerName} (${sale.transactionNumber || sale.id})`
    });

    // 4. Kredit Utang PPN Keluaran (2-1004) jika ada pajak
    if (taxAmount > 0 && ppnAccount) {
      lines.push({
        accountId: ppnAccount.id,
        accountCodeSnapshot: ppnAccount.code,
        accountNameSnapshot: ppnAccount.name,
        debit: 0,
        credit: taxAmount,
        memo: `Utang PPN Keluaran: ${sale.customerName} (${sale.transactionNumber || sale.id})`
      });
    }
  } else {
    // Penjualan Tunai / Transfer (Lunas). Split: satu baris debit per rekening penerima.
    const splits = paymentMethod === "SPLIT" ? parsePaymentSplits(sale.paymentSplits) ?? [] : [];
    const splitTotal = splits.reduce((sum, part) => sum + part.amount, 0);
    if (splits.length && Math.abs(splitTotal - totalSale) < 1) {
      for (const part of splits) {
        let partAccount = defaultCashAccount;
        if (part.rekeningId) {
          const rek = await prisma.rekeningAccount.findUnique({ where: { id: part.rekeningId }, include: { account: true } });
          if (rek?.account) partAccount = rek.account;
        }
        lines.push({
          accountId: partAccount.id,
          accountCodeSnapshot: partAccount.code,
          accountNameSnapshot: partAccount.name,
          debit: part.amount,
          credit: 0,
          memo: `Penerimaan ${part.method === "TF" ? "Transfer" : "Tunai"} (Split) ${part.rekeningNameSnapshot || ""}: ${sale.customerName} (${sale.transactionNumber || sale.id})`
        });
      }
    } else {
      lines.push({
        accountId: bankAccount.id,
        accountCodeSnapshot: bankAccount.code,
        accountNameSnapshot: bankAccount.name,
        debit: totalSale,
        credit: 0,
        memo: `Penerimaan Kas/Bank Penjualan: ${sale.customerName} (${sale.transactionNumber || sale.id})`
      });
    }

    // Kredit Pendapatan Penjualan (DPP)
    lines.push({
      accountId: revenueAccount.id,
      accountCodeSnapshot: revenueAccount.code,
      accountNameSnapshot: revenueAccount.name,
      debit: 0,
      credit: dppAmount,
      memo: taxAmount > 0
        ? `Pendapatan Penjualan DPP: ${sale.customerName} (${sale.transactionNumber || sale.id})`
        : `Pendapatan Penjualan: ${sale.customerName} (${sale.transactionNumber || sale.id})`
    });

    // Kredit Utang PPN Keluaran (2-1004) jika ada pajak
    if (taxAmount > 0 && ppnAccount) {
      lines.push({
        accountId: ppnAccount.id,
        accountCodeSnapshot: ppnAccount.code,
        accountNameSnapshot: ppnAccount.name,
        debit: 0,
        credit: taxAmount,
        memo: `Utang PPN Keluaran: ${sale.customerName} (${sale.transactionNumber || sale.id})`
      });
    }
  }

  // Double-entry validation
  const totalDebit = lines.reduce((sum, l) => sum + l.debit, 0);
  const totalCredit = lines.reduce((sum, l) => sum + l.credit, 0);
  const diff = Math.abs(totalDebit - totalCredit);
  if (diff > 0.01) {
    throw new Error(`Jurnal Penjualan tidak seimbang! Debit=${totalDebit}, Kredit=${totalCredit}`);
  }

  const journal = await postJournalEntry(
    {
      entryDate: sale.saleDate,
      sourceType: "SALES",
      sourceId: sale.id,
      postingType: "INVOICE",
      tipeId: sale.tipeId,
      tipeCodeSnapshot: sale.tipeCodeSnapshot,
      description: `Penjualan ${sale.transactionNumber || sale.id}: ${sale.customerName} (Rp ${totalSale.toLocaleString("id-ID")})`,
      lines
    },
    effectiveActor
  );

  // Link journal to sales record
  await prisma.salesRecord.update({
    where: { id: sale.id },
    data: { journalEntryId: journal.id }
  });

  return journal;
}

/**
 * Otomatis mem-posting jurnal pengakuan Harga Pokok Penjualan (HPP) & pengurangan persediaan.
 * Aturan Akuntansi:
 * - Debit Harga Pokok Penjualan (5-1001)
 * - Kredit Persediaan Barang Dagang (1-1005)
 * Dihitung dari akumulasi modal riil per item terjual.
 */
/** Modal per satuan dari master barang inventory (via ID produk ERP, SKU, atau kode di depan productRef). */
async function inventoryCostFor(item: { productId?: string | null; productRef?: string | null }) {
  if (typeof prisma?.inventoryProduct?.findFirst !== "function") return 0;
  const erpId = item.productId && /^\d+$/.test(item.productId) ? Number(item.productId) : undefined;
  const ref = (item.productRef || "").trim();
  const firstToken = ref.split(/\s+/)[0];
  // Dicoba berurutan: ID ERP, ID lokal, SKU persis, lalu kode di depan productRef.
  const candidates = [
    ...(erpId ? [{ erpProductId: erpId }] : []),
    ...(item.productId && !erpId ? [{ id: item.productId }] : []),
    ...(ref ? [{ sku: ref }] : []),
    ...(firstToken && firstToken !== ref ? [{ sku: firstToken }] : [])
  ];
  for (const where of candidates) {
    const product = await prisma.inventoryProduct.findFirst({ where, select: { costPrice: true } });
    if (product) return Number(product.costPrice);
  }
  return 0;
}

export async function postSalesCogsJournal(
  saleOrId: string | SalesRecord,
  actor?: SalesPostingActor
) {
  await ensureStandardAccounts();

  const id = typeof saleOrId === "string" ? saleOrId : (saleOrId as any).id;
  const sale =
    typeof saleOrId === "object" && "items" in saleOrId && Array.isArray((saleOrId as any).items)
      ? (saleOrId as any)
      : await prisma.salesRecord.findUnique({
          where: { id },
          include: {
            items: true
          }
        });

  if (!sale) throw new Error("Data penjualan tidak ditemukan.");
  if (sale.approvalStatus !== "approved") return null;

  await assertPeriodOpen(sale.saleDate);

  const effectiveActor: SalesPostingActor = actor || {
    id: sale.createdByUserId,
    name: sale.createdByNameSnapshot,
    role: (sale.createdByRoleSnapshot as Role) || "FINANCE"
  };

  // Resolve COA
  const cogsAccount = await getAccountByCode("5-1001");
  if (!cogsAccount) throw new Error("Akun Harga Pokok Penjualan (5-1001) tidak ditemukan.");

  const inventoryAccount = await getAccountByCode("1-1005");
  if (!inventoryAccount) throw new Error("Akun Persediaan Barang Dagang (1-1005) tidak ditemukan.");

  // HPP dari biaya FIFO barang yang benar-benar keluar dari stok SLM. Bila penjualan tidak memotong stok SLM
  // (mis. ERP / barang manual tanpa master), pakai modal yang tercatat; tanpa modal, HPP ditandai belum lengkap.
  let totalCogs = 0;
  const incompleteNotes: string[] = [];
  const stockCost = await saleStockCost(sale.stockReleaseReference);
  if (stockCost) {
    totalCogs = Math.round(stockCost.total);
    incompleteNotes.push(...stockCost.notes);
  } else {
    for (const item of sale.items) {
      const qty = Number(item.quantity) || 0;
      if (qty <= 0) continue;

      let unitCost = 0;
      const manualData = item.manualProduct as Record<string, unknown> | null;
      const manualCost = Number(manualData?.costPrice);
      if (Number.isFinite(manualCost) && manualCost > MINIMUM_REAL_COST_THRESHOLD) unitCost = manualCost;

      if (unitCost <= 0) {
        const inventoryCost = await inventoryCostFor(item);
        if (inventoryCost > MINIMUM_REAL_COST_THRESHOLD) unitCost = inventoryCost;
      }

      if (unitCost <= 0 && item.productRef) {
        const latestPurchaseItem = await prisma.purchaseOrderItem.findFirst({
          where: { itemCode: item.productRef },
          orderBy: { purchaseOrder: { orderDate: "desc" } },
          select: { unitPriceIdr: true }
        });
        if (latestPurchaseItem && Number(latestPurchaseItem.unitPriceIdr) > MINIMUM_REAL_COST_THRESHOLD) {
          unitCost = Number(latestPurchaseItem.unitPriceIdr);
        }
      }

      if (unitCost <= 0) {
        incompleteNotes.push(`${item.productRef}: modal belum diketahui`);
        continue;
      }
      totalCogs += Math.round(qty * unitCost);
    }
  }

  const cogsStatus = incompleteNotes.length ? "INCOMPLETE" : "COMPLETE";
  const cogsNote = incompleteNotes.length ? incompleteNotes.join("; ").slice(0, 1000) : null;
  await prisma.salesRecord.update({ where: { id: sale.id }, data: { cogsStatus, cogsNote } }).catch(() => undefined);

  const cogsSourceId = sale.stockReleaseReference && stockCost ? sale.stockReleaseReference : sale.id;
  await reverseStaleCogsJournal(sale.cogsJournalEntryId, cogsSourceId, effectiveActor);

  if (totalCogs <= 0) return null;

  const lines: JournalLineInput[] = [
    {
      accountId: cogsAccount.id,
      accountCodeSnapshot: cogsAccount.code,
      accountNameSnapshot: cogsAccount.name,
      debit: totalCogs,
      credit: 0,
      memo: `HPP Penjualan ${sale.transactionNumber || sale.id}: ${sale.customerName}`
    },
  ];
  // Barang titipan: modalnya menjadi utang ke penitip, bukan pengurangan persediaan SLM.
  const consignmentCost = stockCost ? Math.min(totalCogs, Math.round(stockCost.consignmentTotal)) : 0;
  const ownCost = totalCogs - consignmentCost;
  if (ownCost > 0) {
    lines.push({
      accountId: inventoryAccount.id,
      accountCodeSnapshot: inventoryAccount.code,
      accountNameSnapshot: inventoryAccount.name,
      debit: 0,
      credit: ownCost,
      memo: `Pengurangan Persediaan Barang Dagang (${sale.transactionNumber || sale.id})`
    });
  }
  if (consignmentCost > 0) {
    const consignmentPayable = await accountForRole("CONSIGNMENT_PAYABLE");
    lines.push({
      accountId: consignmentPayable.id,
      accountCodeSnapshot: consignmentPayable.code,
      accountNameSnapshot: consignmentPayable.name,
      debit: 0,
      credit: consignmentCost,
      memo: `Hak penitip atas barang titipan terjual (${sale.transactionNumber || sale.id})`
    });
  }

  const journal = await postJournalEntry(
    {
      entryDate: sale.saleDate,
      sourceType: "SALES",
      sourceId: cogsSourceId,
      postingType: "COGS",
      tipeId: sale.tipeId,
      tipeCodeSnapshot: sale.tipeCodeSnapshot,
      description: `HPP & Pengurangan Persediaan: ${sale.transactionNumber || sale.id} (${sale.customerName})${cogsNote ? " · HPP belum lengkap" : ""}`,
      lines
    },
    effectiveActor
  );

  await prisma.salesRecord.update({
    where: { id: sale.id },
    data: { cogsJournalEntryId: journal.id }
  });

  return journal;
}

/**
 * Jurnal penjualan mengikuti isi nota terbaru: jurnal lama dibalik, lalu diposting ulang.
 * Nota yang belum punya jurnal (draft yang baru difinalkan) langsung diposting.
 */
export async function repostSalesInvoiceJournal(salesRecordId: string, actor: SalesPostingActor, reason: string) {
  const sale = await prisma.salesRecord.findUnique({ where: { id: salesRecordId }, select: { journalEntryId: true, saleDate: true } });
  if (!sale) return null;
  // Periksa periode dulu supaya jurnal lama tidak terlanjur dibalik tanpa pengganti.
  await assertPeriodOpen(sale.saleDate);
  if (sale.journalEntryId) {
    const journal = await prisma.journalEntry.findUnique({ where: { id: sale.journalEntryId }, select: { status: true } });
    if (journal?.status === "POSTED") await reverseJournalEntry(sale.journalEntryId, actor, reason);
    if (journal) await prisma.journalEntry.update({ where: { id: sale.journalEntryId }, data: { sourceId: `${salesRecordId}:sebelum-edit-${Date.now()}` } });
    await prisma.salesRecord.update({ where: { id: salesRecordId }, data: { journalEntryId: null } });
  }
  return postSalesInvoiceJournal(salesRecordId);
}

/**
 * Membalik seluruh jurnal penjualan (Invoice & COGS) ketika transaksi dibatalkan (Cancelled).
 */
export async function reverseSalesJournals(
  salesRecordId: string,
  actor: SalesPostingActor,
  reason: string
) {
  const sale = await prisma.salesRecord.findUnique({
    where: { id: salesRecordId },
    select: {
      id: true,
      journalEntryId: true,
      cogsJournalEntryId: true
    }
  });

  if (!sale) return { invoiceReversed: false, cogsReversed: false };

  let invoiceReversed = false;
  let cogsReversed = false;

  // 1. Reversal Jurnal Invoice Penjualan
  if (sale.journalEntryId) {
    try {
      await reverseJournalEntry(sale.journalEntryId, actor, reason);
      invoiceReversed = true;
    } catch (err) {
      console.warn(`[REVERSAL] Gagal membalik jurnal penjualan ${sale.journalEntryId}:`, err);
    }
  }

  // 2. Reversal Jurnal HPP
  if (sale.cogsJournalEntryId) {
    try {
      await reverseJournalEntry(sale.cogsJournalEntryId, actor, reason);
      cogsReversed = true;
    } catch (err) {
      console.warn(`[REVERSAL] Gagal membalik jurnal HPP ${sale.cogsJournalEntryId}:`, err);
    }
  }

  return { invoiceReversed, cogsReversed };
}
