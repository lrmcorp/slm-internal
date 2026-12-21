import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { TokoBawahFillForm } from "@/components/tokoBawah/TokoBawahFillForm";
import { ConfirmShipmentButton, TokoBawahSettingsCard } from "@/components/tokoBawah/TokoBawahActions";
import { getCurrentUser } from "@/lib/auth/session";
import { canUseSuratJalan } from "@/lib/suratJalan/access";
import { getWhatsappProviderStatus } from "@/lib/whatsapp/whatsappClient";
import { getTokoBawahSettings, tokoBawahLink } from "@/lib/tokoBawah/settings";
import { listOpenRequests, listShipments, tokoBawahMessage, type ShipmentRow } from "@/lib/tokoBawah/store";

export const dynamic = "force-dynamic";

const qty = (value: number) => value.toLocaleString("id-ID", { maximumFractionDigits: 2 });
const time = (value: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" }).format(new Date(value));

const NOTA: Record<ShipmentRow["aiStatus"], { text: string; badge: string; edge: string }> = {
  cocok: { text: "Nota cocok", badge: "bg-emerald-100 text-emerald-900 ring-emerald-300", edge: "border-l-emerald-600" },
  beda: { text: "Nota beda", badge: "bg-red-100 text-red-800 ring-red-300", edge: "border-l-red-600" },
  gagal_baca: { text: "Nota tidak terbaca", badge: "bg-amber-100 text-amber-900 ring-amber-300", edge: "border-l-amber-500" },
  belum: { text: "Belum dicek", badge: "bg-slate-100 text-slate-800 ring-slate-300", edge: "border-l-slate-400" }
};

function Shipment({ row, canEditSale }: { row: ShipmentRow; canEditSale: boolean }) {
  const style = NOTA[row.aiStatus];
  const customers = Array.from(new Set(row.requests.map((r) => r.customerName)));
  return (
    <li className={`border-l-4 px-4 py-3 ${style.edge}`}>
      <div className="flex gap-3">
        <a href={row.photoUrl} target="_blank" rel="noreferrer" className="shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={row.photoUrl} alt="Foto nota toko bawah" className="h-16 w-16 rounded-lg border border-slate-200 object-cover sm:h-20 sm:w-20" />
        </a>
        <div className="min-w-0 flex-1">
          <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-bold ring-1 ring-inset ${style.badge}`}>{style.text}</span>
          <p className="mt-1 font-semibold leading-snug text-slate-900 [overflow-wrap:anywhere]">{customers.join(", ")}</p>
          <p className="mt-0.5 text-xs text-slate-700">
            {row.notaNumber ? <>No. <span className="font-mono">{row.notaNumber}</span> · </> : null}
            {row.submittedVia === "link" && row.submittedName !== "Toko bawah" ? `Toko bawah (${row.submittedName})` : row.submittedVia === "link" ? "Toko bawah" : row.submittedName}, {time(row.createdAt)}
            {row.confirmedName ? ` · dicek ${row.confirmedName}` : ""}
          </p>
        </div>
      </div>
      {row.aiStatus !== "cocok" && row.aiNote && <p className="mt-2 text-sm text-slate-900">{row.aiNote}</p>}
      <ul className="mt-2 divide-y divide-slate-100 rounded-lg bg-slate-50 text-sm">
        {row.requests.map((r) => {
          const short = r.suppliedQty < r.requestedQty;
          return (
            <li key={r.id} className="flex items-start justify-between gap-3 px-3 py-2">
              <div className="min-w-0">
                <p className="text-slate-900 [overflow-wrap:anywhere]">{r.customerName} · {r.productName}</p>
                <p className="text-xs text-slate-700">
                  {canEditSale ? <Link href={`/penjualan/${r.salesRecordId}`} className="underline underline-offset-2 hover:text-slate-950">{r.transactionNumber || "Draft"}</Link> : <span>{r.transactionNumber || "Draft"}</span>}
                  {" · "}<span className="font-mono">{r.productRef}</span>
                  {r.invoiceAdjust === "disesuaikan" && " · jumlah di nota sudah dikurangi"}
                  {r.invoiceAdjust === "manual_selesai" && " · nota sudah diubah manual"}
                </p>
                {r.invoiceAdjust === "manual" && <p className="text-xs font-semibold text-amber-900">Ubah nota manual: {r.invoiceAdjustNote}</p>}
              </div>
              <span className={`shrink-0 text-right tabular-nums ${short ? "font-semibold text-red-800" : "text-slate-800"}`}>
                {qty(r.suppliedQty)}/{qty(r.requestedQty)}{r.unit ? <span className="block text-xs font-normal text-slate-700">{r.unit}</span> : null}
              </span>
            </li>
          );
        })}
      </ul>
      {(row.aiStatus !== "cocok" || row.requests.some((r) => r.invoiceAdjust === "manual")) && <div className="mt-2"><ConfirmShipmentButton id={row.id} /></div>}
    </li>
  );
}

export default async function TokoBawahPage({ searchParams }: { searchParams?: Promise<{ kiriman?: string }> }) {
  const user = await getCurrentUser();
  if (!canUseSuratJalan(user)) redirect("/no-access");
  const isOwner = user.role === "OWNER" || user.role === "SUPERVISOR";
  const filter = (await searchParams)?.kiriman === "semua" ? "semua" : "perlu_cek";
  const [requests, shipments, settings] = await Promise.all([listOpenRequests(), listShipments(filter), getTokoBawahSettings()]);
  const link = settings.baseUrl ? tokoBawahLink(settings) : null;
  const waText = link && requests.length ? tokoBawahMessage(requests, link) : null;
  const waHref = waText ? `https://wa.me/${settings.phone}?text=${encodeURIComponent(waText)}` : null;
  const tabs = [{ key: "perlu_cek", label: "Perlu dicek" }, { key: "semua", label: "Semua kiriman" }];

  return (
    <AppShell>
      <header className="mb-4">
        <h2 className="text-xl font-bold text-slate-900">Toko Bawah</h2>
        <p className="mt-1 text-sm text-slate-800">Stok kosong otomatis dipesan ke toko bawah. Kalau toko bawah sibuk, isi di sini lalu foto notanya.</p>
      </header>

      {isOwner && (settings.phone ? (
        <details className="mb-5 rounded-xl border border-slate-200 bg-white">
          <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-semibold text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700">Pengaturan WA dan link toko bawah</summary>
          <div className="border-t border-slate-100"><TokoBawahSettingsCard phone={settings.phone} link={link} autoReady={getWhatsappProviderStatus().ready} /></div>
        </details>
      ) : (
        <div className="mb-5"><TokoBawahSettingsCard phone={settings.phone} link={link} autoReady={getWhatsappProviderStatus().ready} /></div>
      ))}

      <section aria-labelledby="pesanan-menunggu" className="mb-6">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 id="pesanan-menunggu" className="text-lg font-semibold text-slate-900">Pesanan menunggu <span className="text-slate-700">({requests.length})</span></h3>
          {waHref && settings.phone && (
            <a href={waHref} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700">
              Kirim ulang ke WA
            </a>
          )}
        </div>
        <TokoBawahFillForm requests={requests} endpoint="/api/toko-bawah" allowCancel />
      </section>

      <section aria-labelledby="kiriman-toko-bawah">
        <h3 id="kiriman-toko-bawah" className="mb-2 text-lg font-semibold text-slate-900">Kiriman dan nota</h3>
        <nav aria-label="Filter kiriman" className="mb-3 grid grid-cols-2 gap-1 rounded-xl bg-slate-200/70 p-1 sm:inline-grid sm:w-auto">
          {tabs.map((tab) => (
            <Link key={tab.key} href={tab.key === "perlu_cek" ? "/penjualan/toko-bawah" : "/penjualan/toko-bawah?kiriman=semua"} aria-current={filter === tab.key ? "page" : undefined}
              className={`flex min-h-11 items-center justify-center rounded-lg px-4 text-sm font-semibold ${filter === tab.key ? "bg-white text-slate-900 shadow-sm" : "text-slate-800 hover:text-slate-950"} focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700`}>
              {tab.label}
            </Link>
          ))}
        </nav>
        {shipments.length ? (
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
            {shipments.map((row) => <Shipment key={row.id} row={row} canEditSale={isOwner} />)}
          </ul>
        ) : (
          <p className="rounded-xl border border-slate-200 bg-white px-4 py-6 text-center text-sm text-slate-800">{filter === "perlu_cek" ? "Semua nota toko bawah sudah cocok." : "Belum ada kiriman."}</p>
        )}
      </section>
    </AppShell>
  );
}
