import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { TokoBawahFillForm } from "@/components/tokoBawah/TokoBawahFillForm";
import { ConfirmButton, ReceivePrButton, ShipmentOkButton, TokoBawahSettingsCard } from "@/components/tokoBawah/TokoBawahActions";
import { PurchaseRequestForm } from "@/components/tokoBawah/PurchaseRequestForm";
import { hasRole } from "@/lib/auth/roles";
import { listProductOptions } from "@/lib/inventory/service";
import { getCurrentUser } from "@/lib/auth/session";
import { canUseSuratJalan } from "@/lib/suratJalan/access";
import { getWhatsappProviderStatus } from "@/lib/whatsapp/whatsappClient";
import { getTokoBawahSettings, tokoBawahLink } from "@/lib/tokoBawah/settings";
import { listInvoices, listOpenRequests, listPurchaseRequests, listUninvoicedShipments, tokoBawahMessage, type InvoiceRow, type PurchaseRequestRow, type ShipmentRow } from "@/lib/tokoBawah/store";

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

/** Barang dikelompokkan per customer (beberapa nota customer yang sama digabung); nomor urut dan kode barang dibuat menonjol supaya gampang dicocokkan dengan tulisan di foto. */
function ItemLines({ requests, canOpenSale }: { requests: ShipmentRow["requests"]; canOpenSale: boolean }) {
  const groups = new Map<string, ShipmentRow["requests"]>();
  for (const r of requests) {
    const key = `${r.purchaseRequestId ? "pr" : "jual"}|${r.customerName.trim().toLowerCase()}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  let no = 0;
  return (
    <div className="space-y-3">
      {Array.from(groups.values()).map((items) => {
        const first = items[0];
        const isPr = Boolean(first.purchaseRequestId);
        const notas = Array.from(new Map(items.map((r) => [r.salesRecordId ?? r.purchaseRequestId ?? r.id, r.transactionNumber || "Draft"])).entries());
        const manyNotas = notas.length > 1;
        return (
          <section key={first.customerName} className="overflow-hidden rounded-lg border border-slate-200">
            <h4 className="flex flex-wrap items-baseline gap-x-2 border-b border-slate-200 bg-slate-50 px-3 py-2 text-sm">
              {isPr && <span className="rounded bg-sky-100 px-1.5 py-0.5 text-xs font-bold text-sky-900 ring-1 ring-inset ring-sky-300">PR</span>}
              <span className="font-semibold text-slate-900 [overflow-wrap:anywhere]">{first.customerName}</span>
              <span className="text-xs text-slate-700">
                {notas.map(([id, number], index) => (
                  <span key={id}>
                    {index > 0 && ", "}
                    {canOpenSale && !isPr ? <Link href={`/penjualan/${id}`} className={`underline underline-offset-2 hover:text-slate-950 ${focus}`}>{number}</Link> : number}
                  </span>
                ))}
                {" · "}{items.length} barang
              </span>
            </h4>
            <ol className="divide-y divide-slate-100 text-sm">
              {items.map((r) => {
                no += 1;
                const short = r.suppliedQty < r.requestedQty;
                return (
                  <li key={r.id} className="grid grid-cols-[1.75rem_minmax(0,1fr)_auto] items-start gap-x-2 px-3 py-2">
                    <span className="pt-0.5 text-right text-xs tabular-nums text-slate-600">{no}.</span>
                    <div className="min-w-0">
                      <p className="font-mono font-semibold text-slate-900 [overflow-wrap:anywhere]">{r.productRef}</p>
                      <p className="text-xs text-slate-700 [overflow-wrap:anywhere]">{r.productName}{manyNotas ? ` · ${r.transactionNumber || "Draft"}` : ""}</p>
                      {r.invoiceAdjust === "disesuaikan" && <p className="text-xs text-slate-700">Jumlah di nota sudah dikurangi</p>}
                      {r.invoiceAdjust === "manual_selesai" && <p className="text-xs text-slate-700">Nota sudah diubah manual</p>}
                      {r.invoiceAdjust === "manual" && <p className="text-xs font-semibold text-amber-900">Ubah nota manual: {r.invoiceAdjustNote}</p>}
                      {isPr && r.receivedAt && <p className="text-xs font-semibold text-emerald-800">Diterima ke stok · {r.receivedName}</p>}
                    </div>
                    <p className="text-right tabular-nums">
                      <span className={`text-base font-bold ${short ? "text-red-800" : "text-slate-900"}`}>{qty(r.suppliedQty)}</span>
                      {r.unit ? <span className="ml-1 text-xs text-slate-700">{r.unit}</span> : null}
                      {short && <span className="block text-xs font-semibold text-red-800">pesan {qty(r.requestedQty)}</span>}
                    </p>
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
    </div>
  );
}

/** Foto besar di samping daftar (desktop) atau di atasnya (HP), supaya bisa dibaca baris per baris tanpa membuka tab lain. */
function PhotoBeside({ url, alt, children }: { url: string; alt: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-start">
      <figure className="lg:sticky lg:top-4">
        <a href={url} target="_blank" rel="noreferrer" className={`block overflow-hidden rounded-lg border border-slate-200 bg-slate-100 ${focus}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={alt} loading="lazy" className="mx-auto max-h-[70vh] w-full object-contain" />
        </a>
        <figcaption className="mt-1 text-xs text-slate-700">Ketuk foto untuk memperbesar.</figcaption>
      </figure>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function totalsLine(requests: ShipmentRow["requests"]) {
  const byUnit = new Map<string, number>();
  for (const r of requests) byUnit.set(r.unit || "", (byUnit.get(r.unit || "") ?? 0) + r.suppliedQty);
  return `${requests.length} barang · ${Array.from(byUnit.entries()).map(([unit, total]) => `${qty(total)}${unit ? ` ${unit}` : ""}`).join(" + ")}`;
}

const who = (via: string, name: string) => (via === "link" ? (name && name !== "Toko bawah" ? `Toko bawah (${name})` : "Toko bawah") : name);

function SuratJalan({ row, canOpenSale, canOk }: { row: ShipmentRow; canOpenSale: boolean; canOk: boolean }) {
  const customers = Array.from(new Set(row.requests.map((r) => r.customerName)));
  const manual = row.requests.some((r) => r.invoiceAdjust === "manual");
  const ok = Boolean(row.confirmedAt);
  const prWaiting = row.requests.filter((r) => r.purchaseRequestId && !r.receivedAt);
  return (
    <li className={`border-l-4 px-4 py-4 ${ok ? "border-l-emerald-600" : "border-l-transparent"}`}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          {ok ? (
            <span className="inline-block rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-900 ring-1 ring-inset ring-emerald-300">Oke · {row.confirmedName}, {time(row.confirmedAt!)}</span>
          ) : (
            <span className="inline-block rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-800 ring-1 ring-inset ring-slate-300">Belum dicek</span>
          )}
          <p className="mt-1 font-semibold leading-snug text-slate-900 [overflow-wrap:anywhere]">{customers.join(", ")}</p>
          <p className="mt-0.5 text-xs text-slate-700">Surat jalan {time(row.createdAt)} · {who(row.submittedVia, row.submittedName)} · {totalsLine(row.requests)}</p>
        </div>
        {canOk && <div className="hidden lg:block"><ShipmentOkButton id={row.id} confirmed={ok} manual={manual} /></div>}
      </div>
      <PhotoBeside url={row.photoUrl} alt={`Foto surat jalan ${customers.join(", ")}`}>
        <ItemLines requests={row.requests} canOpenSale={canOpenSale} />
        {canOk && prWaiting.length > 0 && <div className="mt-3"><ReceivePrButton shipmentId={row.id} count={prWaiting.length} /></div>}
        {!canOk && prWaiting.length > 0 && <p className="mt-2 text-xs text-slate-700">Barang PR menunggu diterima owner.</p>}
        {manual && !canOk && <div className="mt-2"><ConfirmButton url={`/api/toko-bawah/shipments/${row.id}`} label="Nota sudah diubah" /></div>}
        {/* Di HP tombol ada di bawah daftar: dicek dulu dari foto ke barang terakhir, baru oke. */}
        {canOk && <div className="mt-3 lg:hidden"><ShipmentOkButton id={row.id} confirmed={ok} manual={manual} /></div>}
      </PhotoBeside>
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
        <ul className="space-y-5 border-t border-slate-100 p-3">
          {row.shipments.map((sj) => (
            <li key={sj.id}>
              <p className="mb-2 text-xs text-slate-700">Surat jalan {time(sj.createdAt)} · {totalsLine(sj.requests)}</p>
              <PhotoBeside url={sj.photoUrl} alt="Foto surat jalan">
                <ItemLines requests={sj.requests} canOpenSale={canOpenSale} />
              </PhotoBeside>
            </li>
          ))}
        </ul>
      </details>
      {(row.aiStatus === "beda" || row.aiStatus === "gagal_baca") && <div className="mt-2"><ConfirmButton url={`/api/toko-bawah/invoices/${row.id}`} label="Sudah dicek" /></div>}
    </li>
  );
}

const PR_STATUS: Record<string, { text: string; tone: string }> = {
  menunggu: { text: "Menunggu surat jalan", tone: "text-slate-800" },
  dikirim: { text: "Dikirim, belum diterima", tone: "text-amber-900" },
  diterima: { text: "Diterima ke stok", tone: "text-emerald-800" },
  batal: { text: "Batal", tone: "text-slate-600" },
  diabaikan: { text: "Dihapus dari daftar", tone: "text-slate-600" }
};

function PurchaseRequestList({ rows }: { rows: PurchaseRequestRow[] }) {
  return (
    <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
      {rows.map((row) => (
        <li key={row.id} className="px-4 py-3">
          <p className="text-sm">
            <span className="font-mono font-semibold text-slate-900">{row.number}</span>
            <span className="text-slate-700"> · {row.createdByName} · {time(row.createdAt)}</span>
          </p>
          {row.note && <p className="text-xs text-slate-700 [overflow-wrap:anywhere]">{row.note}</p>}
          <ul className="mt-1 space-y-0.5 text-sm">
            {row.items.map((item) => {
              const state = PR_STATUS[item.receivedAt ? "diterima" : item.status] ?? PR_STATUS.menunggu;
              return (
                <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="min-w-0 [overflow-wrap:anywhere]"><span className="font-mono font-semibold text-slate-900">{item.productRef}</span> <span className="text-slate-700">{item.productName}</span></span>
                  <span className="tabular-nums text-slate-900">
                    {item.suppliedQty != null ? `${qty(item.suppliedQty)}/` : ""}{qty(item.requestedQty)}{item.unit ? ` ${item.unit}` : ""}
                    <span className={`ml-2 text-xs font-semibold ${state.tone}`}>{state.text}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </li>
      ))}
    </ul>
  );
}

export default async function TokoBawahPage({ searchParams }: { searchParams?: Promise<{ invoice?: string }> }) {
  const user = await getCurrentUser();
  if (!canUseSuratJalan(user)) redirect("/no-access");
  const isOwner = user.role === "OWNER" || user.role === "SUPERVISOR";
  const filter = (await searchParams)?.invoice === "semua" ? "semua" : "perlu_cek";
  const canPr = hasRole(user, "OWNER") || hasRole(user, "SUPERVISOR") || hasRole(user, "ADMIN");
  const [requests, shipments, invoices, settings, purchaseRequests, products] = await Promise.all([
    listOpenRequests(), listUninvoicedShipments(), listInvoices(filter), getTokoBawahSettings(),
    canPr ? listPurchaseRequests(15) : Promise.resolve([]), canPr ? listProductOptions() : Promise.resolve([])
  ]);
  const link = settings.baseUrl ? tokoBawahLink(settings) : null;
  const waText = link && requests.length ? tokoBawahMessage(requests, link) : null;
  const waHref = waText && settings.phone ? `https://wa.me/${settings.phone}?text=${encodeURIComponent(waText)}` : null;
  const tabs = [{ key: "perlu_cek", label: "Perlu dicek" }, { key: "semua", label: "Semua invoice" }];
  const settingsCard = <TokoBawahSettingsCard phone={settings.phone} link={link} autoReady={getWhatsappProviderStatus().ready} />;

  return (
    <AppShell>
      <header className="mb-4">
        <h2 className="text-xl font-bold text-slate-900">Toko Bawah</h2>
        <p className="mt-1 text-sm text-slate-800">Barang yang dicentang “Ambil dari toko bawah” di Input Penjualan (hanya bisa saat stoknya 0) dipesan ke toko bawah. Invoice MJ: barang tanpa harga modal. Toko bawah membuat surat jalan, lalu besoknya invoice dari beberapa surat jalan.</p>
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

      {canPr && (
        <section aria-labelledby="purchase-request" className="mb-8">
          <h3 id="purchase-request" className="mb-1 text-lg font-semibold text-slate-900">Purchase Request</h3>
          <p className="mb-2 text-sm text-slate-800">Pesan stok ke toko bawah tanpa penjualan. Tampil di daftar toko bawah atas nama Anda; barangnya masuk stok toko utama setelah owner menekan Terima.</p>
          <div className="mb-3 rounded-xl border border-slate-200 bg-white">
            <PurchaseRequestForm products={products.map((p) => ({ sku: p.sku, name: p.name, unit: p.unit }))} />
          </div>
          {purchaseRequests.length > 0 && <PurchaseRequestList rows={purchaseRequests} />}
        </section>
      )}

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
        <h3 id="surat-jalan-belum" className="mb-1 text-lg font-semibold text-slate-900">
          2. Surat jalan belum diinvoice <span className="text-slate-700">({shipments.length})</span>
          {shipments.some((row) => !row.confirmedAt) && <span className="ml-2 text-sm font-normal text-slate-800">{shipments.filter((row) => !row.confirmedAt).length} belum dicek</span>}
        </h3>
        <p className="mb-2 text-sm text-slate-800">Toko bawah memilih surat jalan ini saat membuat invoice lewat link.</p>
        {shipments.length ? (
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
            {[...shipments].sort((a, b) => Number(Boolean(a.confirmedAt)) - Number(Boolean(b.confirmedAt))).map((row) => <SuratJalan key={row.id} row={row} canOpenSale={isOwner} canOk={isOwner} />)}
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
