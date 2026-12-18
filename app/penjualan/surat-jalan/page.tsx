import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { SuratJalanMatchActions } from "@/components/suratJalan/SuratJalanMatchActions";
import { SuratJalanUploader } from "@/components/suratJalan/SuratJalanUploader";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { can } from "@/lib/auth/roles";
import { canUseSuratJalan } from "@/lib/suratJalan/access";
import { listSuratJalan, WAITING_NOTE, type SuratJalanRow, type SuratJalanStatus } from "@/lib/suratJalan/store";

export const dynamic = "force-dynamic";

const qty = (value: number) => value.toLocaleString("id-ID", { maximumFractionDigits: 2 });
const day = (value: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "Asia/Jakarta" }).format(new Date(`${value}T12:00:00+07:00`));
const time = (value: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" }).format(new Date(value));

const STATUS: Record<SuratJalanStatus, { text: string; badge: string; edge: string }> = {
  cocok: { text: "Cocok", badge: "bg-emerald-100 text-emerald-900 ring-emerald-300", edge: "border-l-emerald-600" },
  perlu_cek: { text: "Perlu dicek", badge: "bg-amber-100 text-amber-900 ring-amber-300", edge: "border-l-amber-500" },
  gagal_baca: { text: "Tidak terbaca", badge: "bg-red-100 text-red-800 ring-red-300", edge: "border-l-red-600" }
};
const WAITING_STYLE = { text: "Menunggu nota", badge: "bg-sky-100 text-sky-900 ring-sky-300", edge: "border-l-sky-600" };

function SuratJalanItem({ row, highlight = false, canOpenSale }: { row: SuratJalanRow; highlight?: boolean; canOpenSale: boolean }) {
  const waiting = row.status !== "cocok" && row.matchNote === WAITING_NOTE;
  const style = waiting ? WAITING_STYLE : STATUS[row.status];
  return (
    <li className={`flex gap-3 border-l-4 px-4 py-3 ${style.edge} ${highlight ? "bg-amber-50/60" : ""}`}>
      <a href={row.photoUrl} target="_blank" rel="noreferrer" className="shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={row.photoUrl} alt="Foto surat jalan" className="h-16 w-16 rounded-lg border border-slate-200 object-cover sm:h-20 sm:w-20" />
      </a>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 font-semibold text-slate-900 [overflow-wrap:anywhere]">{itemsLine(row)}</p>
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ring-1 ring-inset ${style.badge}`}>{style.text}</span>
        </div>
        <p className="mt-0.5 text-xs text-slate-700">
          {row.notaNumber ? <>No. <span className="font-mono">{row.notaNumber}</span> · </> : null}
          {row.notaDate ? `Tgl nota ${day(row.notaDate)} · ` : ""}
          Difoto {row.uploadedByName}, {time(row.createdAt)}
        </p>
        {row.sale ? (
          <div className="mt-1 flex flex-wrap items-center gap-x-3 text-sm">
            {canOpenSale ? (
              <Link href={`/penjualan/${row.sale.id}`} className="font-semibold text-slate-900 underline underline-offset-2 hover:text-slate-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700">
                Nota {row.sale.transactionNumber || "-"} · {row.sale.customerName} · {day(row.sale.saleDate)}
              </Link>
            ) : (
              <span className="font-semibold text-slate-900">Nota {row.sale.transactionNumber || "-"} · {row.sale.customerName} · {day(row.sale.saleDate)}</span>
            )}
            {row.confirmedByName && <span className="text-xs text-slate-700">dipilih {row.confirmedByName}</span>}
            <SuratJalanMatchActions id={row.id} matched />
          </div>
        ) : (
          <>
            <p className="mt-1 text-sm text-slate-800">{waiting ? WAITING_NOTE : row.suggestions.length ? "Pilih nota penjualan untuk surat jalan ini." : row.matchNote ?? "Pilih nota penjualan untuk surat jalan ini."}</p>
            <SuratJalanMatchActions
              id={row.id}
              waiting={waiting}
              suggestions={row.suggestions.map((s) => ({
                id: s.id,
                score: s.score,
                label: `${s.customerName} · ${s.items.map((item) => `${[item.code, item.name].filter(Boolean).join(" ")} ${qty(item.quantity)}`).join(", ")}`,
                detail: `Nota ${s.transactionNumber || "-"}, ${day(s.saleDate)}`
              }))}
            />
          </>
        )}
      </div>
    </li>
  );
}

function itemsLine(row: SuratJalanRow) {
  if (!row.items.length) return "Isi foto tidak terbaca";
  return row.items.map((item) => `${item.name} ${qty(item.quantity)}${item.unit ? ` ${item.unit}` : ""}`).join(", ");
}

export default async function SuratJalanPage({ searchParams }: { searchParams?: Promise<{ status?: string; baru?: string }> }) {
  const user = await getCurrentUser();
  if (!canUseSuratJalan(user)) redirect("/no-access");
  // Admin dan tim packing tidak membuka detail nota (ada nominal rupiah); cukup nomor nota dan customer.
  const canOpenSale = Boolean(user) && user!.role !== "ADMIN" && can(user!, "penjualan.create");
  const params = await searchParams;
  const requested = params?.status;
  const filter: SuratJalanStatus | "semua" = requested === "cocok" || requested === "semua" ? requested : "perlu_cek";
  const [rows, needCheck, fresh] = await Promise.all([
    listSuratJalan(filter),
    prisma.suratJalanBawah.count({ where: { status: { in: ["perlu_cek", "gagal_baca"] } } }).catch(() => 0),
    params?.baru ? listSuratJalan("semua", 1, params.baru).then((r) => r[0] ?? null).catch(() => null) : Promise.resolve(null)
  ]);
  const tabs: { key: typeof filter; label: string }[] = [
    { key: "perlu_cek", label: needCheck ? `Perlu dicek (${needCheck})` : "Perlu dicek" },
    { key: "cocok", label: "Cocok" },
    { key: "semua", label: "Semua" }
  ];

  return (
    <AppShell>
      <div className="mb-4">
        <h2 className="aj-page-title text-2xl font-bold sm:text-3xl">Surat Jalan Toko Bawah</h2>
        <p className="mt-1 text-sm text-slate-700">Foto surat jalan saat ambil barang ke bawah. Sistem membaca isinya dan mencarikan nota penjualannya.</p>
      </div>

      <SuratJalanUploader />

      {fresh && (
        <section aria-labelledby="sj-baru" className="mb-5">
          <h3 id="sj-baru" className="mb-2 text-sm font-bold text-slate-900">
            {fresh.sale ? "Foto barusan sudah cocok dengan nota ini" : "Foto barusan: pilih nota penjualannya"}
          </h3>
          <ul className="overflow-hidden rounded-xl border-2 border-amber-400 bg-white">
            <SuratJalanItem row={fresh} highlight canOpenSale={canOpenSale} />
          </ul>
        </section>
      )}

      <nav aria-label="Status surat jalan" className="mb-4 grid grid-cols-3 gap-1 rounded-xl bg-slate-200/70 p-1 sm:inline-grid sm:w-auto">
        {tabs.map((tab) => (
          <Link
            key={tab.key}
            href={tab.key === "perlu_cek" ? "/penjualan/surat-jalan" : `/penjualan/surat-jalan?status=${tab.key}`}
            aria-current={tab.key === filter ? "page" : undefined}
            className={`flex min-h-11 items-center justify-center rounded-lg px-2 text-center text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 sm:px-5 ${tab.key === filter ? "bg-white text-slate-900 shadow-sm" : "text-slate-700 hover:bg-white/60"}`}
          >
            {tab.label}
          </Link>
        ))}
      </nav>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <p className="font-semibold text-slate-900">{filter === "perlu_cek" ? "Semua surat jalan sudah cocok." : "Belum ada surat jalan."}</p>
          <p className="mt-1 text-sm text-slate-700">Tekan Foto surat jalan setiap kali ambil barang dari toko bawah.</p>
        </div>
      ) : (
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
          {rows.filter((row) => row.id !== fresh?.id).map((row) => <SuratJalanItem key={row.id} row={row} canOpenSale={canOpenSale} />)}
        </ul>
      )}
    </AppShell>
  );
}
