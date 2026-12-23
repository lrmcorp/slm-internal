import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { TokoBawahFillForm } from "@/components/tokoBawah/TokoBawahFillForm";
import { ConfirmButton, TokoBawahSettingsCard } from "@/components/tokoBawah/TokoBawahActions";
import { getCurrentUser } from "@/lib/auth/session";
import { canUseSuratJalan } from "@/lib/suratJalan/access";
import { getWhatsappProviderStatus } from "@/lib/whatsapp/whatsappClient";
import { getTokoBawahSettings, tokoBawahLink } from "@/lib/tokoBawah/settings";
import { listInvoices, listOpenRequests, listUninvoicedShipments, tokoBawahMessage, type InvoiceRow, type ShipmentRow } from "@/lib/tokoBawah/store";

export const dynamic = "force-dynamic";

const qty = (value: number) => value.toLocaleString("id-ID", { maximumFractionDigits: 2 });
const time = (value: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" }).format(new Date(value));
const focus = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

const INVOICE: Record<InvoiceRow["aiStatus"], { text: string; badge: string; edge: string }> = {
  cocok: { text: "Invoice cocok", badge: "bg-emerald-100 text-emerald-900 ring-emerald-300", edge: "border-l-emerald-600" },
  beda: { text: "Invoice beda", badge: "bg-red-100 text-red-800 ring-red-300", edge: "border-l-red-600" },
  gagal_baca: { text: "Invoice tidak terbaca", badge: "bg-amber-100 text-amber-900 ring-amber-300", edge: "border-l-amber-500" },
  belum: { text: "Sedang dicocokkan", badge: "bg-slate-100 text-slate-800 ring-slate-300", edge: "border-l-slate-400" }
};

function Photo({ url, alt }: { url: string; alt: string }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" className={`shrink-0 ${focus}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt={alt} className="h-14 w-14 rounded-lg border border-slate-200 object-cover sm:h-16 sm:w-16" />
    </a>
  );
}

function ItemLines({ requests, canOpenSale }: { requests: ShipmentRow["requests"]; canOpenSale: boolean }) {
  return (
    <ul className="divide-y divide-slate-100 rounded-lg bg-slate-50 text-sm">
      {requests.map((r) => {
        const short = r.suppliedQty < r.requestedQty;
        return (
          <li key={r.id} className="flex items-start justify-between gap-3 px-3 py-2">
            <div className="min-w-0">
              <p className="text-slate-900 [overflow-wrap:anywhere]">{r.customerName} · {r.productName}</p>
              <p className="text-xs text-slate-700">
                {canOpenSale ? <Link href={`/penjualan/${r.salesRecordId}`} className="underline underline-offset-2 hover:text-slate-950">{r.transactionNumber || "Draft"}</Link> : <span>{r.transactionNumber || "Draft"}</span>}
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
  );
}

const who = (via: string, name: string) => (via === "link" ? (name && name !== "Toko bawah" ? `Toko bawah (${name})` : "Toko bawah") : name);

function SuratJalan({ row, canOpenSale }: { row: ShipmentRow; canOpenSale: boolean }) {
  const customers = Array.from(new Set(row.requests.map((r) => r.customerName)));
  const manual = row.requests.some((r) => r.invoiceAdjust === "manual");
  return (
    <li className="px-4 py-3">
      <div className="flex gap-3">
        <Photo url={row.photoUrl} alt="Foto surat jalan" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold leading-snug text-slate-900 [overflow-wrap:anywhere]">{customers.join(", ")}</p>
          <p className="mt-0.5 text-xs text-slate-700">{who(row.submittedVia, row.submittedName)}, {time(row.createdAt)}</p>
        </div>
      </div>
      <div className="mt-2"><ItemLines requests={row.requests} canOpenSale={canOpenSale} /></div>
      {manual && <div className="mt-2"><ConfirmButton url={`/api/toko-bawah/shipments/${row.id}`} label="Nota sudah diubah" /></div>}
    </li>
  );
}

function Invoice({ row, canOpenSale }: { row: InvoiceRow; canOpenSale: boolean }) {
  const style = INVOICE[row.aiStatus];
  const customers = Array.from(new Set(row.shipments.flatMap((sj) => sj.requests.map((r) => r.customerName))));
  return (
    <li className={`border-l-4 px-4 py-3 ${style.edge}`}>
      <div className="flex gap-3">
        <Photo url={row.photoUrl} alt="Foto invoice toko bawah" />
        <div className="min-w-0 flex-1">
          <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-bold ring-1 ring-inset ${style.badge}`}>{style.text}</span>
          <p className="mt-1 font-semibold leading-snug text-slate-900 [overflow-wrap:anywhere]">{row.shipments.length} surat jalan · {customers.join(", ")}</p>
          <p className="mt-0.5 text-xs text-slate-700">
            {row.invoiceNumber ? <>No. <span className="font-mono">{row.invoiceNumber}</span> · </> : null}
            {who("link", row.submittedName)}, {time(row.createdAt)}
            {row.confirmedName ? ` · dicek ${row.confirmedName}` : ""}
          </p>
        </div>
      </div>
      {row.aiStatus !== "cocok" && row.aiNote && <p className="mt-2 text-sm text-slate-900">{row.aiNote}</p>}
      <details className="mt-2 rounded-lg border border-slate-200">
        <summary className={`flex min-h-11 cursor-pointer items-center px-3 text-sm font-semibold text-slate-900 ${focus}`}>Lihat surat jalan</summary>
        <ul className="space-y-3 border-t border-slate-100 p-3">
          {row.shipments.map((sj) => (
            <li key={sj.id} className="flex gap-3">
              <div className="hidden sm:block"><Photo url={sj.photoUrl} alt="Foto surat jalan" /></div>
              <div className="min-w-0 flex-1">
                <p className="mb-1 text-xs text-slate-700">
                  Surat jalan {time(sj.createdAt)}
                  <span className="sm:hidden"> · <a href={sj.photoUrl} target="_blank" rel="noreferrer" className={`font-semibold underline underline-offset-2 ${focus}`}>foto</a></span>
                </p>
                <ItemLines requests={sj.requests} canOpenSale={canOpenSale} />
              </div>
            </li>
          ))}
        </ul>
      </details>
      {(row.aiStatus === "beda" || row.aiStatus === "gagal_baca") && <div className="mt-2"><ConfirmButton url={`/api/toko-bawah/invoices/${row.id}`} label="Sudah dicek" /></div>}
    </li>
  );
}

export default async function TokoBawahPage({ searchParams }: { searchParams?: Promise<{ invoice?: string }> }) {
  const user = await getCurrentUser();
  if (!canUseSuratJalan(user)) redirect("/no-access");
  const isOwner = user.role === "OWNER" || user.role === "SUPERVISOR";
  const filter = (await searchParams)?.invoice === "semua" ? "semua" : "perlu_cek";
  const [requests, shipments, invoices, settings] = await Promise.all([listOpenRequests(), listUninvoicedShipments(), listInvoices(filter), getTokoBawahSettings()]);
  const link = settings.baseUrl ? tokoBawahLink(settings) : null;
  const waText = link && requests.length ? tokoBawahMessage(requests, link) : null;
  const waHref = waText && settings.phone ? `https://wa.me/${settings.phone}?text=${encodeURIComponent(waText)}` : null;
  const tabs = [{ key: "perlu_cek", label: "Perlu dicek" }, { key: "semua", label: "Semua invoice" }];
  const settingsCard = <TokoBawahSettingsCard phone={settings.phone} link={link} autoReady={getWhatsappProviderStatus().ready} />;

  return (
    <AppShell>
      <header className="mb-4">
        <h2 className="text-xl font-bold text-slate-900">Toko Bawah</h2>
        <p className="mt-1 text-sm text-slate-800">Stok kosong otomatis dipesan ke toko bawah. Toko bawah membuat surat jalan, lalu besoknya invoice dari beberapa surat jalan.</p>
        {user.role === "OWNER" && (
          <nav aria-label="Bagian toko bawah" className="mt-3 grid max-w-sm grid-cols-2 gap-1 rounded-xl bg-slate-200/70 p-1">
            <span aria-current="page" className="flex min-h-11 items-center justify-center rounded-lg bg-white text-sm font-semibold text-slate-900 shadow-sm">Proses</span>
            <Link href="/penjualan/toko-bawah/riwayat" className={`flex min-h-11 items-center justify-center rounded-lg text-sm font-semibold text-slate-800 hover:text-slate-950 ${focus}`}>Riwayat</Link>
          </nav>
        )}
      </header>

      {isOwner && (settings.phone ? (
        <details className="mb-5 rounded-xl border border-slate-200 bg-white">
          <summary className={`flex min-h-11 cursor-pointer items-center px-4 text-sm font-semibold text-slate-900 ${focus}`}>Pengaturan WA dan link toko bawah</summary>
          <div className="border-t border-slate-100">{settingsCard}</div>
        </details>
      ) : <div className="mb-5">{settingsCard}</div>)}

      <section aria-labelledby="pesanan-menunggu" className="mb-8">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 id="pesanan-menunggu" className="text-lg font-semibold text-slate-900">1. Pesanan menunggu surat jalan <span className="text-slate-700">({requests.length})</span></h3>
          {waHref && (
            <a href={waHref} target="_blank" rel="noreferrer" className={`inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900 hover:bg-slate-50 ${focus}`}>
              Kirim ulang ke WA
            </a>
          )}
        </div>
        <TokoBawahFillForm requests={requests} endpoint="/api/toko-bawah" allowCancel={!isOwner} allowDismiss={isOwner} />
      </section>

      <section aria-labelledby="surat-jalan-belum" className="mb-8">
        <h3 id="surat-jalan-belum" className="mb-1 text-lg font-semibold text-slate-900">2. Surat jalan belum diinvoice <span className="text-slate-700">({shipments.length})</span></h3>
        <p className="mb-2 text-sm text-slate-800">Toko bawah memilih surat jalan ini saat membuat invoice lewat link.</p>
        {shipments.length ? (
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
            {shipments.map((row) => <SuratJalan key={row.id} row={row} canOpenSale={isOwner} />)}
          </ul>
        ) : (
          <p className="rounded-xl border border-slate-200 bg-white px-4 py-6 text-center text-sm text-slate-800">Semua surat jalan sudah diinvoice.</p>
        )}
      </section>

      <section aria-labelledby="invoice-toko-bawah">
        <h3 id="invoice-toko-bawah" className="mb-2 text-lg font-semibold text-slate-900">3. Invoice</h3>
        <nav aria-label="Filter invoice" className="mb-3 grid grid-cols-2 gap-1 rounded-xl bg-slate-200/70 p-1 sm:inline-grid sm:w-auto">
          {tabs.map((tab) => (
            <Link key={tab.key} href={tab.key === "perlu_cek" ? "/penjualan/toko-bawah#invoice-toko-bawah" : "/penjualan/toko-bawah?invoice=semua#invoice-toko-bawah"} aria-current={filter === tab.key ? "page" : undefined}
              className={`flex min-h-11 items-center justify-center rounded-lg px-4 text-sm font-semibold ${filter === tab.key ? "bg-white text-slate-900 shadow-sm" : "text-slate-800 hover:text-slate-950"} ${focus}`}>
              {tab.label}
            </Link>
          ))}
        </nav>
        {invoices.length ? (
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
            {invoices.map((row) => <Invoice key={row.id} row={row} canOpenSale={isOwner} />)}
          </ul>
        ) : (
          <p className="rounded-xl border border-slate-200 bg-white px-4 py-6 text-center text-sm text-slate-800">{filter === "perlu_cek" ? "Semua invoice sudah cocok." : "Belum ada invoice."}</p>
        )}
      </section>
    </AppShell>
  );
}
