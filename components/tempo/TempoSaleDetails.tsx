import type { TempoSaleSummary } from "@/lib/tempo/saleSummaries";

const rupiah = (value: number) => `Rp${Math.round(value).toLocaleString("id-ID")}`;
const qty = (value: number) => value.toLocaleString("id-ID", { maximumFractionDigits: 2 });

/** Daftar barang nota Tempo yang bisa dibuka-tutup (elemen details bawaan: bisa diketuk dan dipakai keyboard). */
export function TempoSaleItems({ summary, compact = false }: { summary?: TempoSaleSummary; compact?: boolean }) {
  if (!summary || summary.items.length === 0) return null;
  return (
    <details className={`group rounded-lg border border-slate-200 bg-slate-50/70 ${compact ? "mt-2 w-48 max-w-full" : "mt-3"}`}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 whitespace-nowrap px-3 text-sm font-semibold text-slate-700 [&::-webkit-details-marker]:hidden">
        <span>{summary.items.length} barang</span>
        <span className="text-xs text-slate-500 group-open:hidden">Lihat ▾</span>
        <span className="hidden text-xs text-slate-500 group-open:inline">Tutup ▴</span>
      </summary>
      <ul className="divide-y divide-slate-200 border-t border-slate-200 text-sm">
        {summary.items.map((item, index) => (
          <li key={`${item.code}-${index}`} className="flex items-start justify-between gap-3 px-3 py-2">
            <span className="min-w-0">
              <span className="block truncate font-medium text-slate-900">{item.name || item.code}</span>
              <span className="block text-xs text-slate-500">
                {item.name ? `${item.code} · ` : ""}{qty(item.quantity)} {item.unit || ""} × {rupiah(item.unitPrice)}
              </span>
            </span>
            <span className="shrink-0 font-semibold tabular-nums text-slate-800">{rupiah(item.subtotal)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function formatNotaDate(value?: string) {
  if (!value) return "-";
  return new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta" }).format(new Date(value));
}
