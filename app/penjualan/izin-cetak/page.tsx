import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { DecidePrintButtons, RequestPrintButton } from "@/components/sales/PrintApprovalButtons";
import { formatNotaDate } from "@/components/tempo/TempoSaleDetails";
import { can } from "@/lib/auth/roles";
import { getCurrentUser } from "@/lib/auth/session";
import { getSalesRecordForUser } from "@/lib/sales/access";
import { canPrintSale, listPrintApprovals, printApprovalStatusBySale } from "@/lib/sales/printApproval";

export const dynamic = "force-dynamic";

const STATUS_LABEL = { pending_approval: "Menunggu", approved: "Disetujui", rejected: "Ditolak" } as const;
const STATUS_TONE = { pending_approval: "bg-amber-100 text-amber-900", approved: "bg-emerald-100 text-emerald-800", rejected: "bg-red-100 text-red-800" } as const;

export default async function PrintApprovalPage({ searchParams }: { searchParams?: Promise<{ sale?: string }> }) {
  const user = await getCurrentUser();
  if (!can(user, "penjualan.create") && user.role !== "OWNER") redirect("/no-access");
  const isOwner = user.role === "OWNER";
  const saleId = (await searchParams)?.sale;
  const sale = saleId ? await getSalesRecordForUser(saleId, user) : undefined;
  const allowed = sale ? await canPrintSale(user, sale) : false;
  const pending = sale && !isOwner ? (await printApprovalStatusBySale([sale.id], user.id))[sale.id] === "pending" : false;
  const rows = await listPrintApprovals(isOwner ? {} : { userId: user.id });
  const waiting = rows.filter((row) => row.status === "pending_approval");
  const history = rows.filter((row) => row.status !== "pending_approval").slice(0, 20);

  return (
    <AppShell>
      <div className="mb-5 max-w-2xl">
        <h2 className="aj-page-title text-3xl font-bold">Izin Cetak Nota</h2>
        <p className="mt-2 text-sm text-slate-600">
          {isOwner
            ? "Admin perlu izin Anda untuk mencetak nota hari sebelumnya. Izin berlaku 24 jam sejak disetujui."
            : "Nota hari sebelumnya hanya bisa dicetak setelah disetujui Owner. Izin berlaku 24 jam."}
        </p>
      </div>

      {sale && !isOwner && (
        <section className="aj-surface mb-5 max-w-2xl rounded-xl border border-slate-200 bg-white p-4">
          <p className="font-bold text-slate-900">{sale.customerName}</p>
          <p className="text-sm text-slate-600">Nota {sale.transactionNumber || "-"} · {formatNotaDate(sale.transactionAt || sale.saleDate)}</p>
          <div className="mt-3">
            {allowed ? (
              <Link href={`/print/sales/${encodeURIComponent(sale.id)}/continuous`} className="inline-flex min-h-11 items-center rounded-lg bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800">Cetak sekarang</Link>
            ) : (
              <RequestPrintButton saleId={sale.id} pending={pending} />
            )}
          </div>
        </section>
      )}

      <section className="max-w-2xl" aria-labelledby="izin-menunggu">
        <h3 id="izin-menunggu" className="mb-2 text-sm font-bold text-slate-700">Menunggu persetujuan ({waiting.length})</h3>
        {waiting.length === 0 ? (
          <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">Tidak ada permintaan.</p>
        ) : (
          <ul className="space-y-2">
            {waiting.map((row) => (
              <li key={row.id} className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="font-semibold text-slate-900">{row.customerName || "-"} <span className="font-mono text-xs font-normal text-slate-500">{row.transactionNumber || ""}</span></p>
                <p className="mt-0.5 text-xs text-slate-600">Diminta {row.requestedByName} · {formatNotaDate(row.createdAt)}</p>
                {isOwner && <div className="mt-3"><DecidePrintButtons id={row.id} /></div>}
              </li>
            ))}
          </ul>
        )}
      </section>

      {history.length > 0 && (
        <section className="mt-6 max-w-2xl" aria-labelledby="izin-riwayat">
          <h3 id="izin-riwayat" className="mb-2 text-sm font-bold text-slate-700">Riwayat keputusan</h3>
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {history.map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className="min-w-0">
                  <span className="block truncate font-semibold text-slate-900">{row.customerName || "-"} <span className="font-mono text-xs font-normal text-slate-500">{row.transactionNumber || ""}</span></span>
                  <span className="block text-xs text-slate-600">{row.requestedByName} · {row.decidedByName ? `${row.decidedByName}, ` : ""}{formatNotaDate(row.decidedAt || row.createdAt)}</span>
                </span>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${STATUS_TONE[row.status]}`}>{STATUS_LABEL[row.status]}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </AppShell>
  );
}
