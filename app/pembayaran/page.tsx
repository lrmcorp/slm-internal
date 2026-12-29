import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { getCurrentUser } from "@/lib/auth/session";
import { hasRole } from "@/lib/auth/roles";
import { formatCurrency } from "@/lib/currency";
import { listPaid, listUnpaid, rematchOpen, type PaidRow, type UnpaidRow } from "@/lib/bankNotifications/store";
import { ConfirmPaidButton, PublishDraftButton } from "@/components/bankNotifications/BankNotificationActions";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ tab?: string; lihat?: string }> };

const DAY = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

function dayLabel(key: string) {
  const now = Date.now() + 7 * 3600_000;
  if (key === new Date(now).toISOString().slice(0, 10)) return "Hari ini";
  if (key === new Date(now - 86_400_000).toISOString().slice(0, 10)) return "Kemarin";
  return DAY.format(new Date(`${key}T00:00:00Z`));
}

type CustomerRow = { key: string; customerName: string; notas: PaidRow[]; lastAt: string; confirmedByName: string | null; open: PaidRow[] };

/** Satu customer = satu baris per hari, seperti di Riwayat Penjualan. */
function groupByCustomer(list: PaidRow[]): CustomerRow[] {
  const map = new Map<string, CustomerRow>();
  for (const row of list) {
    const key = row.customerName.trim().toLowerCase();
    const g = map.get(key) ?? { key, customerName: row.customerName, notas: [], lastAt: row.verifiedAt, confirmedByName: null, open: [] };
    g.notas.push(row);
    if (row.verifiedAt > g.lastAt) g.lastAt = row.verifiedAt;
    if (row.confirmedAt) g.confirmedByName = row.confirmedByName; else g.open.push(row);
    map.set(key, g);
  }
  return Array.from(map.values());
}

const TIME = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });

/** Nota yang transfernya sudah masuk ke rekening (terverifikasi dari notifikasi bank), dengan nominal uang masuk per customer (atas permintaan pemilik). */
export default async function PembayaranPage({ searchParams }: Props) {
  const user = await getCurrentUser();
  if (user.id === "unauthenticated") redirect("/login");
  if (!hasRole(user, "ADMIN") && user.role !== "OWNER") redirect("/no-access");
  const params = await searchParams;
  if (params.tab === "belum") return <UnpaidView />;
  const all = params.lihat === "semua";
  const canConfirm = hasRole(user, "ADMIN") || user.role === "OWNER";
  await rematchOpen().catch(() => undefined);
  const rows = await listPaid(!all);
  const days = Array.from(new Set(rows.map((r) => r.dayKey)));

  return (
    <AppShell>
      <div className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6">
        <header>
          <h1 className="text-2xl font-bold text-slate-900">Pembayaran</h1>
          <p className="mt-1 text-sm text-slate-700">Transfer customer yang sudah masuk ke rekening dan terverifikasi. {canConfirm ? "Setelah dicek, tekan Konfirmasi (atau Publish untuk draft). Nota hilang dari daftar dan masuk Siap Dikirim tim packing." : "Admin mengonfirmasi nota setelah dicek."}</p>
        </header>

        <PaymentTabs active="sudah" />
        <p className="text-sm">
          <Link href={all ? "/pembayaran" : "/pembayaran?lihat=semua"} className="font-semibold text-brand-800 underline">
            {all ? "Tampilkan yang belum dikonfirmasi saja" : "Lihat juga yang sudah dikonfirmasi (14 hari)"}
          </Link>
        </p>

        {!rows.length && (
          <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-700">
            {all ? "Belum ada transfer yang terverifikasi dalam 14 hari terakhir." : "Tidak ada nota yang menunggu konfirmasi."}
          </p>
        )}

        {days.map((day) => {
          const list = rows.filter((r) => r.dayKey === day);
          return (
            <section key={day} aria-labelledby={`hari-${day}`} className="space-y-2">
              <h2 id={`hari-${day}`} className="text-sm font-bold text-slate-900">{dayLabel(day)} <span className="font-normal text-slate-600">· {groupByCustomer(list).length} customer, {list.length} nota</span></h2>
              <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
                {groupByCustomer(list).map((g) => (
                  <li key={g.key} className="flex items-center gap-3 px-4 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {g.customerName}
                        {g.open.some((n) => n.approvalStatus === "draft") && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-900">Draft</span>}
                      </p>
                      <p className="truncate text-xs text-slate-600">
                        {canConfirm && <><span className="font-semibold text-emerald-800">{formatCurrency(g.notas.reduce((sum, n) => sum + n.amount, 0))}</span> · </>}uang masuk {TIME.format(new Date(g.lastAt))}
                      </p>
                    </div>
                    {!g.open.length
                      ? <span className="shrink-0 text-xs text-slate-600">Dikonfirmasi {g.confirmedByName ?? ""}</span>
                      : g.open.some((n) => n.approvalStatus === "draft")
                        ? <PublishDraftButton saleIds={g.open.map((n) => n.saleId)} />
                        : <ConfirmPaidButton saleIds={g.open.map((n) => n.saleId)} />}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </AppShell>
  );
}

function PaymentTabs({ active }: { active: "sudah" | "belum" }) {
  return (
    <nav aria-label="Status pembayaran" className="flex gap-2">
      {([["sudah", "Sudah dibayar", "/pembayaran"], ["belum", "Belum dibayar", "/pembayaran?tab=belum"]] as const).map(([key, label, href]) => (
        <Link key={key} href={href} aria-current={active === key ? "page" : undefined}
          className={`min-h-11 rounded-lg px-4 py-2.5 text-sm font-semibold ${active === key ? "bg-brand-700 text-white" : "border border-slate-300 bg-white text-slate-800"}`}>
          {label}
        </Link>
      ))}
    </nav>
  );
}

type UnpaidGroup = { key: string; customerName: string; total: number; lastAt: string; notas: UnpaidRow[]; draft: boolean };

function groupUnpaid(list: UnpaidRow[]): UnpaidGroup[] {
  const map = new Map<string, UnpaidGroup>();
  for (const row of list) {
    const key = row.customerName.trim().toLowerCase();
    const g = map.get(key) ?? { key, customerName: row.customerName, total: 0, lastAt: row.at, notas: [], draft: false };
    g.total += row.expected;
    g.notas.push(row);
    if (row.at > g.lastAt) g.lastAt = row.at;
    if (row.approvalStatus === "draft") g.draft = true;
    map.set(key, g);
  }
  return Array.from(map.values());
}

/** Nota TF/QRIS 7 hari terakhir yang belum ada uang masuknya. */
async function UnpaidView() {
  const rows = await listUnpaid();
  const days = Array.from(new Set(rows.map((r) => r.dayKey)));
  return (
    <AppShell>
      <div className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6">
        <header>
          <h1 className="text-2xl font-bold text-slate-900">Pembayaran</h1>
          <p className="mt-1 text-sm text-slate-700">Nota transfer/QRIS (termasuk draft) 7 hari terakhir yang belum ada uang masuknya di rekening. Begitu transfer masuk dengan nominal yang sama, nota pindah ke Sudah dibayar.</p>
        </header>
        <PaymentTabs active="belum" />
        {!rows.length && <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-700">Semua nota transfer sudah dibayar.</p>}
        {days.map((day) => {
          const groups = groupUnpaid(rows.filter((r) => r.dayKey === day));
          return (
            <section key={day} aria-labelledby={`belum-${day}`} className="space-y-2">
              <h2 id={`belum-${day}`} className="text-sm font-bold text-slate-900">{dayLabel(day)} <span className="font-normal text-slate-600">· {groups.length} customer</span></h2>
              <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
                {groups.map((g) => (
                  <li key={g.key} className="flex items-center gap-3 px-4 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {g.customerName}
                        {g.draft && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-900">Draft</span>}
                      </p>
                      <p className="truncate text-xs text-slate-600"><span className="font-semibold text-slate-900">{formatCurrency(g.total)}</span> · nota {TIME.format(new Date(g.lastAt))}</p>
                    </div>
                    <span className="shrink-0 rounded bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900">Menunggu transfer</span>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </AppShell>
  );
}
