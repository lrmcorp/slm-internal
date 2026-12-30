import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { InventoryHeader, fmtDate, fmtQty } from "@/components/inventory/ui";
import { can } from "@/lib/auth/roles";
import { getCurrentRole } from "@/lib/auth/session";
import { formatCurrency } from "@/lib/currency";
import { jakartaDateKey } from "@/lib/date/jakarta";
import { getOpnameDifferenceReport } from "@/lib/inventory/service";

export const dynamic = "force-dynamic";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Laporan selisih stock opname: barang yang hitungan fisiknya beda dari sistem, dan nilai ruginya. Hanya Owner. */
export default async function StockOpnameDifferencePage({ searchParams }: { searchParams: Promise<{ dari?: string; sampai?: string; lokasi?: string; jenis?: string }> }) {
  const access = await getCurrentRole();
  if (!can(access, "reports.view")) redirect("/no-access");
  const p = await searchParams;
  const today = jakartaDateKey(new Date());
  const from = p.dari && DAY.test(p.dari) ? p.dari : `${today.slice(0, 8)}01`;
  const until = p.sampai && DAY.test(p.sampai) ? p.sampai : today;
  const kind = p.jenis === "kurang" || p.jenis === "lebih" ? p.jenis : "semua";
  const report = await getOpnameDifferenceReport({
    from: new Date(`${from}T00:00:00+07:00`),
    to: new Date(new Date(`${until}T00:00:00+07:00`).getTime() + 24 * 60 * 60 * 1000),
    locationId: p.lokasi || undefined
  });
  const { summary } = report;
  const rows = report.rows.filter((row) => kind === "semua" || (kind === "kurang" ? row.differenceQty < 0 : row.differenceQty > 0));
  const field = "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm";

  return (
    <AppShell>
      <InventoryHeader
        title="Selisih Stock Opname"
        description="Barang yang hitungan fisiknya beda dari stok sistem. Nilai dihitung dari selisih x harga modal saat opname."
        actions={<Link href="/inventory/opname" className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800">Buka Stock Opname</Link>}
      />

      <form method="get" className="aj-surface mb-4 grid grid-cols-2 gap-3 p-4 md:grid-cols-5">
        <label className="text-sm font-medium text-slate-800">Dari
          <input type="date" name="dari" defaultValue={from} className={`mt-1 ${field}`} />
        </label>
        <label className="text-sm font-medium text-slate-800">Sampai
          <input type="date" name="sampai" defaultValue={until} className={`mt-1 ${field}`} />
        </label>
        <label className="text-sm font-medium text-slate-800">Lokasi
          <select name="lokasi" defaultValue={p.lokasi ?? ""} className={`mt-1 ${field}`}>
            <option value="">Semua lokasi</option>
            {report.locations.map((location) => <option key={location.id} value={location.id}>{location.code} - {location.name}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-800">Tampilkan
          <select name="jenis" defaultValue={kind} className={`mt-1 ${field}`}>
            <option value="semua">Kurang dan lebih</option>
            <option value="kurang">Hanya kurang (rugi)</option>
            <option value="lebih">Hanya lebih</option>
          </select>
        </label>
        <div className="col-span-2 flex items-end md:col-span-1">
          <button type="submit" className="min-h-11 w-full rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white">Tampilkan</button>
        </div>
      </form>

      <dl className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="aj-surface p-4">
          <dt className="text-sm font-medium text-slate-700">Rugi (stok kurang)</dt>
          <dd className="mt-1 text-2xl font-bold text-red-800">{formatCurrency(summary.lossValue)}</dd>
          <dd className="text-xs text-slate-600">Kurang {fmtQty(summary.lossQty)} satuan</dd>
        </div>
        <div className="aj-surface p-4">
          <dt className="text-sm font-medium text-slate-700">Stok lebih</dt>
          <dd className="mt-1 text-2xl font-bold text-slate-900">{formatCurrency(summary.gainValue)}</dd>
          <dd className="text-xs text-slate-600">Lebih {fmtQty(summary.gainQty)} satuan</dd>
        </div>
        <div className="aj-surface p-4">
          <dt className="text-sm font-medium text-slate-700">Bersih (lebih dikurangi rugi)</dt>
          <dd className={`mt-1 text-2xl font-bold ${summary.netValue < 0 ? "text-red-800" : "text-slate-900"}`}>{summary.netValue < 0 ? "-" : ""}{formatCurrency(Math.abs(summary.netValue))}</dd>
          <dd className="text-xs text-slate-600">{summary.lines} baris selisih</dd>
        </div>
      </dl>

      {summary.withoutCost > 0 && (
        <p role="status" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {summary.withoutCost} baris belum punya harga modal, jadi nilainya terhitung Rp0. Isi harga modalnya di Master Barang supaya ruginya terhitung.
        </p>
      )}

      {/* HP: satu barang dua baris. */}
      <ul className="aj-surface divide-y divide-slate-100 md:hidden">
        {rows.map((row) => (
          <li key={row.id} className="flex items-start justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-slate-900">{row.sku} <span className="font-normal text-slate-700">{row.productName}</span></p>
              <p className="text-xs text-slate-600">{fmtDate(row.opnameDate)} · {row.locationCode} · sistem {fmtQty(row.systemQty)}, fisik {fmtQty(row.countedQty)}</p>
            </div>
            <div className="shrink-0 text-right">
              <p className={`text-sm font-bold ${row.differenceQty < 0 ? "text-red-800" : "text-slate-900"}`}>{row.differenceQty > 0 ? "+" : ""}{fmtQty(row.differenceQty)} {row.unit}</p>
              <p className={`text-xs ${row.value < 0 ? "text-red-800" : "text-slate-700"}`}>{row.value < 0 ? "-" : ""}{formatCurrency(Math.abs(row.value))}</p>
            </div>
          </li>
        ))}
        {!rows.length && <li className="px-4 py-8 text-center text-sm text-slate-600">Tidak ada selisih pada rentang ini.</li>}
      </ul>

      <div className="aj-surface hidden overflow-x-auto md:block">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-600">
            <tr>
              <th className="px-3 py-2">Tanggal</th><th className="px-3 py-2">No. Opname</th><th className="px-3 py-2">Lokasi</th><th className="px-3 py-2">Barang</th>
              <th className="px-3 py-2 text-right">Sistem</th><th className="px-3 py-2 text-right">Fisik</th><th className="px-3 py-2 text-right">Selisih</th>
              <th className="px-3 py-2 text-right">Modal</th><th className="px-3 py-2 text-right">Nilai</th><th className="px-3 py-2">Oleh</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-slate-100 align-top">
                <td className="whitespace-nowrap px-3 py-2">{fmtDate(row.opnameDate)}</td>
                <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">{row.opnameNumber}</td>
                <td className="px-3 py-2">{row.locationCode}</td>
                <td className="px-3 py-2"><span className="font-semibold">{row.sku}</span> {row.productName}{row.notes && <div className="text-xs text-slate-600">{row.notes}</div>}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtQty(row.systemQty)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtQty(row.countedQty)}</td>
                <td className={`px-3 py-2 text-right font-semibold tabular-nums ${row.differenceQty < 0 ? "text-red-800" : ""}`}>{row.differenceQty > 0 ? "+" : ""}{fmtQty(row.differenceQty)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{row.unitCost > 0 ? formatCurrency(row.unitCost) : "-"}</td>
                <td className={`px-3 py-2 text-right font-semibold tabular-nums ${row.value < 0 ? "text-red-800" : ""}`}>{row.value < 0 ? "-" : ""}{formatCurrency(Math.abs(row.value))}</td>
                <td className="px-3 py-2 text-xs">{row.createdByName}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={10} className="px-3 py-8 text-center text-slate-600">Tidak ada selisih pada rentang ini.</td></tr>}
          </tbody>
        </table>
      </div>
    </AppShell>
  );
}
