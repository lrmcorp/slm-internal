import { redirect } from "next/navigation";
import Link from "next/link";
import { getCurrentRole } from "@/lib/auth/session";
import { primaryRole } from "@/lib/auth/roles";
import { formatCurrency } from "@/lib/currency";
import { formatJakartaDateTime } from "@/lib/date/jakarta";
import { countNeedsCheck, listDevices, listNotifications, rematchOpen, type BankNotificationRow, type SaleBrief } from "@/lib/bankNotifications/store";
import { LinkThisPhone, MatchControls, ReopenButton, RevokeDeviceButton } from "@/components/bankNotifications/BankNotificationActions";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ tab?: string }> };

const TABS = [
  ["perlu_dicek", "Perlu dicek"],
  ["cocok", "Cocok"],
  ["semua", "Semua"],
] as const;

const saleLabel = (s: SaleBrief) => `${s.transactionNumber ?? "Nota"} · ${s.customerName} · ${formatCurrency(s.total)} · ${formatJakartaDateTime(s.at)}`;

function StatusChip({ row }: { row: BankNotificationRow }) {
  if (row.status === "cocok") return <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-900">Cocok{row.matchedByName === "Otomatis" ? " otomatis" : ""}</span>;
  if (row.status === "diabaikan") return <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">Bukan penjualan</span>;
  if (row.direction !== "masuk") return <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">Arah tidak jelas</span>;
  return <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">{row.candidates.length > 1 ? `${row.candidates.length} nota sama nominal` : "Belum ada notanya"}</span>;
}

export default async function UangMasukPage({ searchParams }: Props) {
  if (primaryRole(await getCurrentRole()) !== "OWNER") redirect("/no-access");
  const tabParam = (await searchParams).tab;
  const tab = TABS.some(([key]) => key === tabParam) ? (tabParam as (typeof TABS)[number][0]) : "perlu_dicek";
  await rematchOpen();
  const [rows, needsCheck, devices] = await Promise.all([listNotifications(tab), countNeedsCheck(), listDevices()]);

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6">
      <header>
        <h1 className="text-2xl font-bold text-slate-900">Uang Masuk Bank</h1>
        <p className="mt-1 text-sm text-slate-700">Notifikasi uang masuk dari myBCA di HP Anda, dicocokkan otomatis ke nota TF berdasarkan nominal dan jam. Hanya Owner yang bisa membuka halaman ini.</p>
      </header>

      <nav aria-label="Status" className="flex gap-2 overflow-x-auto">
        {TABS.map(([key, label]) => (
          <Link key={key} href={`/uang-masuk?tab=${key}`} aria-current={tab === key ? "page" : undefined} className={`min-h-11 shrink-0 rounded-lg px-4 py-2.5 text-sm font-semibold ${tab === key ? "bg-brand-700 text-white" : "border border-slate-300 bg-white text-slate-800"}`}>
            {label}{key === "perlu_dicek" && needsCheck ? ` (${needsCheck})` : ""}
          </Link>
        ))}
      </nav>

      <section aria-label="Daftar uang masuk" className="space-y-3">
        {rows.length === 0 && <p className="rounded-xl border border-slate-200 bg-white px-5 py-6 text-sm text-slate-700">{tab === "perlu_dicek" ? "Tidak ada yang perlu dicek." : "Belum ada notifikasi uang masuk."}</p>}
        {rows.map((row) => (
          <article key={row.id} className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xl font-bold tabular-nums text-slate-900">{formatCurrency(row.amount)}</p>
                <p className="text-sm text-slate-700">{row.senderName ? `dari ${row.senderName} · ` : ""}{formatJakartaDateTime(row.postedAt)} · {row.appLabel}</p>
              </div>
              <StatusChip row={row} />
            </div>
            {row.text && <p className="mt-2 break-words text-sm text-slate-600">{row.title ? `${row.title}: ` : ""}{row.text}</p>}
            {row.status === "cocok" && row.sale && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                <Link href={`/penjualan/${row.sale.id}`} className="min-w-0 text-sm font-semibold text-brand-800 underline underline-offset-2">{saleLabel(row.sale)}</Link>
                <ReopenButton id={row.id} label="Bukan nota ini" />
              </div>
            )}
            {row.status === "diabaikan" && <div className="mt-3 flex justify-end border-t border-slate-100 pt-3"><ReopenButton id={row.id} label="Kembalikan" /></div>}
            {row.status === "perlu_dicek" && (
              <div className="mt-3 border-t border-slate-100 pt-3">
                <MatchControls id={row.id} candidates={row.candidates.map((c) => ({ id: c.id, label: saleLabel(c) }))} />
              </div>
            )}
          </article>
        ))}
      </section>

      <section aria-labelledby="hp" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <h2 id="hp" className="text-lg font-bold text-slate-900">HP penerima notifikasi</h2>
        <LinkThisPhone />
        {devices.length > 0 && (
          <ul className="divide-y divide-slate-100">
            {devices.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="min-w-0 text-sm">
                  <p className="font-semibold text-slate-900">{d.name}</p>
                  <p className="text-slate-600">{d.lastSeenAt ? `Terakhir mengirim ${formatJakartaDateTime(d.lastSeenAt)}` : "Belum pernah mengirim"}</p>
                </div>
                <RevokeDeviceButton id={d.id} name={d.name} />
              </li>
            ))}
          </ul>
        )}
        <p className="text-sm text-slate-700">Supaya aman kalau HP hilang: buat akun dengan role <strong>HP Notifikasi Bank</strong> di Pengaturan → Pengguna, login dengan akun itu di HP penerima, lalu tekan Hubungkan HP ini. Akun itu tidak bisa membuka data apa pun.</p>
        <p className="text-xs text-slate-600">Yang dikirim HP hanya notifikasi myBCA dan BCA mobile yang berisi nominal Rp. Notifikasi berisi OTP, PIN, atau kata sandi tidak pernah dikirim. Teks asli dihapus otomatis setelah 90 hari.</p>
      </section>
    </main>
  );
}
