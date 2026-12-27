import Link from "next/link";
import { cctvEnabledForRequest, deliveryOrdersEnabled } from "@/lib/features";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { TransactionCancelButton } from "@/components/transactions/TransactionCancelButton";
import { DeliveryOrderSyncButton } from "@/components/transactions/DeliveryOrderSyncButton";
import { can } from "@/lib/auth/roles";
import { getCurrentUser } from "@/lib/auth/session";
import { formatJakartaDateTime } from "@/lib/date/jakarta";
import { listAllRekeningAccounts, rekeningForTipe } from "@/lib/business/masterData";
import { PreOrderSettleForm } from "@/components/sales/PreOrderSettleForm";
import { canSettlePreOrder } from "@/lib/sales/preOrderSettle";
import { tokoBawahStatusForSale } from "@/lib/tokoBawah/store";
import { salesRekeningLabel } from "@/lib/sales/rekening";
import { canOpenSaleInHistory, getSalesRecordForUser } from "@/lib/sales/access";
import { prisma } from "@/lib/db/prisma";
import { CctvPackingWidget } from "@/components/cctv/CctvPackingWidget";
import { getCctvDetectionForSales } from "@/lib/cctv/store";
import { SalesReturnModal } from "@/components/sales/SalesReturnModal";

function rupiah(value: number) {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value);
}

function Badge({ value, tone = "slate" }: { value: string; tone?: "slate" | "green" | "amber" | "red" | "blue" }) {
  const colors = {
    slate: "bg-slate-100 text-slate-600",
    green: "bg-brand-50 text-brand-700",
    amber: "bg-amber-50 text-amber-700",
    red: "bg-red-50 text-red-700",
    blue: "bg-blue-50 text-blue-700"
  }[tone];
  return <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${colors}`}>{value}</span>;
}

function statusTone(value?: string) {
  if (value === "approved" || value === "synced" || value === "released" || value === "already_released" || value === "paid" || value === "partial") return "green";
  if (value === "pending_approval" || value === "pending") return "amber";
  if (value === "rejected" || value === "failed" || value === "cancelled") return "red";
  return "slate";
}

function stockReleaseBadge(status?: string) {
  if (status === "released" || status === "already_released") {
    return <Badge value="Terpotong (Released)" tone="green" />;
  }
  if (status === "pending") {
    return <Badge value="Pending Rilis" tone="amber" />;
  }
  if (status === "failed") {
    return <Badge value="Gagal Rilis" tone="red" />;
  }
  return <Badge value="Non-Stok" tone="slate" />;
}

export default async function SalesDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const showCctv = await cctvEnabledForRequest();
  const user = await getCurrentUser();
  const role = user.role;
  if (!can(role, "penjualan.create") && !can(role, "reports.view")) redirect("/");
  const { id } = await params;
  const sale = await getSalesRecordForUser(id, user);
  if (!sale || !(await canOpenSaleInHistory(user, sale))) notFound();
  const [allRekenings, deliveryOrderRow, cctvDetection, salesAccounting, preOrderTempo, preOrderRekenings] = await Promise.all([
    listAllRekeningAccounts(),
    prisma.deliveryOrder.findUnique({
      where: { salesRecordId: sale.id },
      select: {
        id: true,
        doNumber: true,
        status: true,
        packingStatus: true,
        shippingStatus: true,
        receiptPhotoUrl: true,
        items: { select: { id: true } }
      }
    }).catch(() => null),
    showCctv ? getCctvDetectionForSales(sale.id, sale.transactionNumber || undefined).catch(() => null) : Promise.resolve(null),
    prisma.salesRecord.findUnique({
      where: { id: sale.id },
      select: {
        journalEntryId: true,
        journalEntry: {
          select: { id: true, journalNumber: true, status: true, totalDebit: true }
        },
        cogsJournalEntryId: true,
        cogsJournalEntry: {
          select: { id: true, journalNumber: true, status: true, totalDebit: true }
        },
        returns: {
          select: {
            id: true,
            returnNumber: true,
            returnDate: true,
            status: true,
            refundMethod: true,
            subtotalAmount: true,
            totalCostPrice: true,
            journalEntry: { select: { journalNumber: true, status: true } }
          },
          orderBy: { returnDate: "desc" }
        }
      }
    }).catch(() => null),
    sale.isPreOrder ? prisma.tempoReceivable.findUnique({ where: { salesId: sale.id }, select: { id: true, status: true, remainingAmount: true } }).catch(() => null) : Promise.resolve(null),
    sale.isPreOrder ? rekeningForTipe(sale.tipeId).catch(() => []) : Promise.resolve([])
  ]);
  const tokoBawah = await tokoBawahStatusForSale(sale.id).catch(() => []);
  const rekeningLabel = salesRekeningLabel(sale, allRekenings);
  const canManage = can(role, "penjualan.manage");
  const canViewTransactionNumber = role === "OWNER";

  const deliveryOrderSummary = deliveryOrderRow
    ? {
        id: deliveryOrderRow.id,
        doNumber: deliveryOrderRow.doNumber,
        status: deliveryOrderRow.status,
        packingStatus: deliveryOrderRow.packingStatus,
        shippingStatus: deliveryOrderRow.shippingStatus,
        itemCount: deliveryOrderRow.items.length
      }
    : null;

  const cctvData = cctvDetection;

  return (
    <AppShell>
      <div className="mb-4 flex flex-col justify-between gap-3 sm:mb-6 sm:flex-row sm:items-end">
        <div>
          <p className="mb-1 text-xs font-bold uppercase tracking-[0.13em] text-brand-700">Detail Penjualan</p>
          <h2 className="aj-page-title text-2xl font-bold sm:text-3xl [overflow-wrap:anywhere]">{sale.customerName}</h2>
          {canViewTransactionNumber && <p className="mt-2 font-mono text-sm text-slate-500">{sale.transactionNumber || sale.id}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/penjualan" className="inline-flex min-h-11 items-center rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-800 hover:bg-slate-50">Riwayat</Link>
          <Link href={`/penjualan/${sale.id}/invoice`} className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-4 text-sm font-bold text-white hover:bg-brand-700 shadow-xs transition-colors">
            {sale.paymentMethod === "Tempo" ? "Lihat / Simpan Nota Tempo" : "Lihat / Simpan Invoice"}
          </Link>
          <Link href={`/print/sales/${sale.id}/continuous`} className="rounded-xl border border-brand-600 bg-brand-50 px-4 py-2.5 text-sm font-bold text-brand-800 hover:bg-brand-100 shadow-xs transition-colors">Cetak Nota</Link>
          {sale.approvalStatus === "approved" && sale.source !== "MJ" && (
            <SalesReturnModal
              salesRecordId={sale.id}
              transactionNumber={sale.transactionNumber || undefined}
              customerName={sale.customerName}
              isTempo={sale.paymentMethod === "Tempo"}
              rekenings={allRekenings.map((r) => ({ id: r.id, name: r.name }))}
              items={sale.items.map((it) => ({
                id: (it as any).id,
                productRef: it.productRef,
                productName: it.manualProduct?.name || it.productRef,
                quantity: it.quantity,
                unit: it.unitSnapshot || "PCS",
                unitPrice: it.unitPrice,
                discount: it.discount || 0,
                unitCostPrice: it.manualProduct?.costPrice || 0
              }))}
            />
          )}
          {can(role, "penjualan.create") && sale.approvalStatus !== "draft" && (
            <Link href={`/penjualan/input?copyFrom=${encodeURIComponent(sale.id)}`} title="Buat transaksi baru dengan barang yang sama" className="inline-flex min-h-11 items-center rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-800 hover:bg-slate-50">Salin</Link>
          )}
          {canManage && sale.source !== "MJ" && sale.approvalStatus !== "cancelled" && (
            <Link href={`/penjualan/${sale.id}/edit`} className="inline-flex min-h-11 items-center rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-800 hover:bg-slate-50">Edit</Link>
          )}
        </div>
      </div>

      {/* Rincian barang: di HP berupa daftar, di layar lebar berupa tabel */}
      <section aria-labelledby="item-barang" className="aj-surface mb-5 overflow-hidden">
        <div className="flex items-baseline justify-between gap-3 border-b border-slate-200 px-4 py-3 md:px-5">
          <h3 id="item-barang" className="font-bold text-slate-900">Barang ({sale.items.length})</h3>
          <p className="text-sm text-slate-700">Total <b className="text-base tabular-nums text-slate-900">{rupiah(sale.total)}</b></p>
        </div>
        <ul className="divide-y divide-slate-100 md:hidden">
          {sale.items.map((item, index) => (
            <li key={`${item.productRef}-${index}`} className="px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold leading-snug text-slate-900 [overflow-wrap:anywhere]">{item.manualProduct?.name || item.productRef}</p>
                  <p className="mt-0.5 text-xs text-slate-700">
                    <span className="font-mono">{item.manualProduct?.sku || item.productRef}</span> · {[item.warehouseNameSnapshot, item.rackNameSnapshot].filter(Boolean).join(" / ") || "Gudang Utama"}
                  </p>
                </div>
                <p className="shrink-0 text-right font-semibold tabular-nums text-slate-900">{rupiah(item.quantity * item.unitPrice - (item.discount || 0))}</p>
              </div>
              <p className="mt-1 text-sm tabular-nums text-slate-800">
                <b>{item.quantity}</b> {item.unitSnapshot || "Pcs"} × {rupiah(item.unitPrice)}{item.discount ? <span className="text-slate-700"> · diskon {rupiah(item.discount)}</span> : null}
              </p>
            </li>
          ))}
        </ul>
        <div className="hidden overflow-x-auto md:block">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wider text-slate-600">
              <tr>
                <th className="px-5 py-3">Produk / SKU</th>
                <th className="px-5 py-3">Lokasi Stok</th>
                <th className="px-5 py-3 text-right">Qty</th>
                <th className="px-5 py-3">Satuan</th>
                <th className="px-5 py-3 text-right">Harga</th>
                <th className="px-5 py-3 text-right">Diskon</th>
                <th className="px-5 py-3 text-right">Subtotal</th>
              </tr>
            </thead>
            <tbody>
              {sale.items.map((item, index) => (
                <tr key={`${item.productRef}-${index}`} className="border-b border-slate-100 last:border-0">
                  <td className="px-5 py-3 font-semibold text-slate-900">
                    {item.manualProduct?.name || item.productRef}
                    {item.manualProduct?.sku && item.manualProduct.sku !== item.productRef && (
                      <span className="block text-xs font-normal text-slate-600">SKU: {item.manualProduct.sku}</span>
                    )}
                  </td>
                  <td className="px-5 py-3 text-slate-700">{[item.warehouseNameSnapshot, item.rackNameSnapshot].filter(Boolean).join(" / ") || "Gudang Utama"}</td>
                  <td className="px-5 py-3 text-right font-medium tabular-nums">{item.quantity}</td>
                  <td className="px-5 py-3 text-slate-700">{item.unitSnapshot || "Pcs"}</td>
                  <td className="px-5 py-3 text-right tabular-nums">{rupiah(item.unitPrice)}</td>
                  <td className="px-5 py-3 text-right tabular-nums">{rupiah(item.discount || 0)}</td>
                  <td className="px-5 py-3 text-right font-semibold tabular-nums text-slate-900">{rupiah(item.quantity * item.unitPrice - (item.discount || 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {tokoBawah.length > 0 && (
        <section aria-labelledby="status-toko-bawah" className="aj-surface mb-5 p-5">
          <h3 id="status-toko-bawah" className="text-sm font-bold text-slate-900">Barang dari toko bawah</h3>
          <ul className="mt-2 space-y-1 text-sm text-slate-900">
            {tokoBawah.map((row) => {
              const done = row.status === "dikirim" && row.invoiceStatus === "cocok";
              const label = row.status === "menunggu"
                ? "Menunggu surat jalan"
                : !row.invoiceStatus ? "Surat jalan, belum diinvoice"
                : row.invoiceStatus === "cocok" ? "Cocok, selesai" : row.invoiceStatus === "beda" ? "Invoice beda, perlu dicek" : "Invoice perlu dicek";
              return (
                <li key={row.productRef} className="flex flex-wrap items-center gap-x-2">
                  <span><span className="font-mono">{row.productRef}</span> {row.productName}: diminta {row.requestedQty.toLocaleString("id-ID")}{row.suppliedQty != null ? `, dikirim ${row.suppliedQty.toLocaleString("id-ID")}` : ""}{row.unit ? ` ${row.unit}` : ""}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-bold ring-1 ring-inset ${done ? "bg-emerald-100 text-emerald-900 ring-emerald-300" : "bg-amber-100 text-amber-900 ring-amber-300"}`}>{label}</span>
                  {row.invoiceAdjust === "disesuaikan" && <span className="text-xs text-slate-700">Jumlah di nota ini sudah dikurangi.</span>}
                  {row.invoiceAdjust === "manual" && <span className="text-xs font-semibold text-amber-900">{row.invoiceAdjustNote}</span>}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="grid gap-5 lg:grid-cols-2 mb-5">
        {/* Card 2: Pembayaran & Pembukuan Kasir */}
        <section className="aj-surface p-5 flex flex-col justify-between">
          <div>
            <h3 className="mb-4 text-sm font-bold uppercase tracking-wider text-slate-900 border-b border-slate-100 pb-2">
              Pembayaran & Pembukuan Kasir
            </h3>
            <div className="grid grid-cols-2 gap-x-4 gap-y-3">
              <Info label="Tipe Penjualan" value={sale.tipeNameSnapshot ? `${sale.tipeNameSnapshot} (${sale.tipeCodeSnapshot || sale.tipeId})` : (sale.tipeCodeSnapshot || sale.tipeId || "—")} />
              <Info label="Metode Pembayaran" value={sale.isPreOrder ? "PO (DP, pelunasan saat barang diambil)" : sale.paymentMethod} />
              <Info label="Rekening Digunakan" value={rekeningLabel} />
              <Info label="Total Penjualan" value={rupiah(sale.total)} strong />
              {sale.paymentMethod === "Tempo" && (
                <>
                  <Info label="Pembayaran Awal / DP" value={rupiah(sale.initialPaymentAmount || 0)} strong />
                  <Info label={sale.isPreOrder ? "Sisa saat ambil" : "Sisa Tempo"} value={rupiah(preOrderTempo ? Number(preOrderTempo.remainingAmount) : Math.max(0, sale.total - (sale.initialPaymentAmount || 0)))} strong />
                  {sale.dueDate && <Info label={sale.isPreOrder ? "Tanggal ambil" : "Jatuh Tempo"} value={formatJakartaDateTime(sale.dueDate)} />}
                  {sale.initialPaymentRekeningNameSnapshot && <Info label="Rekening DP" value={sale.initialPaymentRekeningNameSnapshot} />}
                </>
              )}
            </div>
            {sale.isPreOrder && (
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                {sale.dpProofUrl ? (
                  <a href={sale.dpProofUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50">Lihat bukti DP</a>
                ) : (
                  <span className="text-sm text-amber-800">Bukti DP belum diunggah.</span>
                )}
                {preOrderTempo && !["paid", "cancelled", "written_off"].includes(preOrderTempo.status) && (
                  <span className="text-sm font-semibold text-sky-900">Menunggu pelunasan · stok belum dipotong, DO belum dibuat.</span>
                )}
                {preOrderTempo?.status === "paid" && <span className="text-sm font-semibold text-brand-800">PO sudah lunas. Stok dipotong dan DO sudah dibuat.</span>}
              </div>
            )}
            {sale.isPreOrder && sale.approvalStatus === "approved" && preOrderTempo && Number(preOrderTempo.remainingAmount) > 0
              && sale.stockReleaseStatus !== "released" && sale.stockReleaseStatus !== "already_released" && canSettlePreOrder(user) && (
              <PreOrderSettleForm
                saleId={sale.id}
                remaining={Number(preOrderTempo.remainingAmount)}
                rekenings={preOrderRekenings.map((item) => ({ id: item.id, name: item.name, isCash: item.isCash === true || item.id === "cash-w" }))}
              />
            )}
            {sale.notes && (
              <div className="mt-4 pt-3 border-t border-slate-100">
                <Info label="Catatan Transaksi" value={sale.notes} />
              </div>
            )}
          </div>
          {canManage && (
            <div className="mt-5 pt-3 border-t border-slate-100">
              {sale.source === "MJ" && sale.approvalStatus !== "cancelled" && <p className="mb-2 text-xs text-slate-600">Transaksi dari MJ. Membatalkan di sini juga mengembalikan stok dan membatalkan transaksinya di MJ.</p>}
              <TransactionCancelButton
                id={sale.id}
                kind="sales"
                disabled={sale.approvalStatus === "cancelled"}
                disabledReason="Transaksi sudah dibatalkan."
              />
            </div>
          )}
        </section>
        {/* Card 1: Informasi Transaksi & Pelanggan */}
        <section className="aj-surface p-5">
          <h3 className="mb-4 text-sm font-bold uppercase tracking-wider text-slate-900 border-b border-slate-100 pb-2">
            Informasi Transaksi & Pelanggan
          </h3>
          <div className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Info label="Tanggal Transaksi" value={sale.transactionAt ? formatJakartaDateTime(sale.transactionAt) : sale.saleDate} />
            <Info
              label="Tanggal & Jam Kirim"
              value={
                sale.deliveryAt
                  ? formatJakartaDateTime(sale.deliveryAt)
                  : sale.shippingMethod === "di Tempat"
                    ? "Langsung di Tempat"
                    : "—"
              }
            />
            <Info label="Dibuat Pada" value={sale.createdAt ? formatJakartaDateTime(sale.createdAt) : "—"} />
            <Info label="Pembuat" value={sale.createdByNameSnapshot || "—"} />
            <Info label="Customer" value={sale.customerName} />
            <Info label="Lokasi" value={sale.customerLocation || "—"} />
            <Info label="Pengiriman" value={sale.shippingMethod || "—"} />
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Status Persetujuan</p>
              <div className="mt-1"><Badge value={sale.approvalStatus || "approved"} tone={statusTone(sale.approvalStatus || "approved")} /></div>
            </div>
            {deliveryOrdersEnabled() && <div>
              <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Surat Jalan (DO)</p>
              <div className="mt-1">
                <DeliveryOrderSyncButton
                  salesRecordId={sale.id}
                  deliveryOrder={deliveryOrderSummary}
                  approvalStatus={sale.approvalStatus}
                  currentUserRole={role}
                />
              </div>
            </div>}
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Status Cetak Struk</p>
              <div className="mt-1">
                {sale.isPrinted ? (
                  <Badge value={`Tercetak${sale.printCount ? ` (${sale.printCount}x)` : ""}`} tone="green" />
                ) : (
                  <Badge value="Belum Dicetak" tone="slate" />
                )}
              </div>
            </div>
            {sale.printedAt && (
              <Info label="Waktu Cetak Terakhir" value={`${formatJakartaDateTime(sale.printedAt)}${sale.printedBy ? ` (${sale.printedBy})` : ""}`} />
            )}
            {sale.source === "MJ" && <Info label="Mode Integrasi MJ" value={sale.integrationProcessingMode || "slm_process_aj"} />}
          </div>
        </section>

      </div>


      {/* CCTV, jurnal, dan stok jarang dibuka: dilipat supaya barang dan pembayaran di atas */}
      <details className="group aj-surface mb-5">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-semibold text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700 md:px-5">
          <span>CCTV, jurnal, dan rilis stok</span>
          <span aria-hidden="true" className="text-slate-600 transition group-open:rotate-180">▾</span>
        </summary>
        <div className="border-t border-slate-100 p-3 md:p-4">
      {/* Widget Verifikasi Meja Packing CCTV */}
      {showCctv && <CctvPackingWidget detection={cctvData as any} />}

      {/* Card 2.5: Integrasi Akuntansi & Buku Jurnal */}
      <section className="aj-surface mb-5 p-5 border-l-4 border-blue-500">
        <div className="flex items-center justify-between border-b border-slate-100 pb-2 mb-3">
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-900">
            Integrasi Akuntansi & Buku Jurnal (Double-Entry)
          </h3>
          <Link href="/akuntansi/jurnal" className="text-xs font-bold text-blue-600 hover:underline">
            Buku Jurnal Umum →
          </Link>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Jurnal Penjualan / Pendapatan</p>
            <div className="mt-1">
              {salesAccounting?.journalEntry ? (
                <Link
                  href={`/akuntansi/jurnal?keyword=${salesAccounting.journalEntry.journalNumber}`}
                  className="inline-flex items-center gap-1.5 font-mono text-sm font-bold text-blue-700 hover:underline"
                >
                  <span>{salesAccounting.journalEntry.journalNumber}</span>
                  <Badge value={salesAccounting.journalEntry.status} tone="green" />
                </Link>
              ) : (
                <span className="text-xs text-slate-400">Belum dibukukan (Menunggu Approval)</span>
              )}
            </div>
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Jurnal HPP & Persediaan</p>
            <div className="mt-1">
              {salesAccounting?.cogsJournalEntry ? (
                <Link
                  href={`/akuntansi/jurnal?keyword=${salesAccounting.cogsJournalEntry.journalNumber}`}
                  className="inline-flex items-center gap-1.5 font-mono text-sm font-bold text-blue-700 hover:underline"
                >
                  <span>{salesAccounting.cogsJournalEntry.journalNumber}</span>
                  <Badge value={salesAccounting.cogsJournalEntry.status} tone="green" />
                </Link>
              ) : (
                <span className="text-xs text-slate-400">Belum dibukukan / Non-Stok</span>
              )}
            </div>
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Status Retur Penjualan</p>
            <div className="mt-1">
              {salesAccounting?.returns && salesAccounting.returns.length > 0 ? (
                <Link href="/penjualan/retur" className="text-xs font-bold text-amber-700 hover:underline">
                  {salesAccounting.returns.length} Retur Tercatat ({rupiah(salesAccounting.returns.reduce((sum, r) => sum + Number(r.subtotalAmount), 0))})
                </Link>
              ) : (
                <span className="text-xs text-slate-400">Tidak ada retur</span>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Card 3: Integrasi Stok Gudang Aneka Jaya (AJ ERP) */}
      <section className="aj-surface mb-5 p-5 border-l-4 border-brand-500">
        <h3 className="mb-3 text-sm font-bold uppercase tracking-wider text-slate-900">
          Integrasi Gudang Aneka Jaya (AJ ERP)
        </h3>
        <p className="mb-4 text-xs text-slate-500">
          Transaksi kasir memotong stok fisik secara langsung di gudang SLM dan mencatat kartu stok otomatis.
        </p>
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Status Rilis Stok</p>
            <div className="mt-1">{stockReleaseBadge(sale.stockReleaseStatus)}</div>
          </div>
          <Info label="Referensi Rilis Stok AJ" value={sale.stockReleaseReference || "—"} />
          <Info label="Waktu Rilis Fisik" value={sale.stockReleasedAt ? formatJakartaDateTime(sale.stockReleasedAt) : "—"} />
        </div>
        {sale.stockReleaseError && (
          <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">
            {sale.stockReleaseError}
          </p>
        )}
      </section>

        </div>
      </details>
    </AppShell>
  );
}

function Info({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div>
      <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-1 ${strong ? "text-lg font-bold text-slate-900" : "text-sm text-slate-700"}`}>{value}</p>
    </div>
  );
}
