import type { ReactNode } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { ShopMomentCard } from "@/components/cctv/ShopMomentCard";
import { StaffEnrollForm } from "@/components/cctv/StaffEnrollForm";
import { StaffFaceForm } from "@/components/cctv/StaffFaceForm";
import { ErrorState } from "@/components/ui/ErrorState";
import { Input } from "@/components/ui/Input";
import { PageContainer, PageHeader, Section } from "@/components/ui/Page";
import { primaryRole } from "@/lib/auth/roles";
import { getCurrentRole } from "@/lib/auth/session";
import { getPeopleReport, listShopMoments, listStaffProfiles } from "@/lib/cctv/people";
import { durationText, reportRange, setupNotes, shiftDate, watchingText } from "@/lib/cctv/peopleFormat";
import { MOMENT_TITLES, salesAround, salesPerDay } from "@/lib/cctv/shopMoments";
import { salesDigest, salesForShopMoments } from "@/lib/cctv/shopSales";
import { listStaffNames, uniqueNames } from "@/lib/cctv/staffNames";
import { formatCurrency } from "@/lib/currency";
import { formatJakartaDate, formatJakartaDateTime, formatJakartaDateTimeCompact, formatJakartaTime, jakartaDateKey } from "@/lib/date/jakarta";
import { cctvEnabledForRequest } from "@/lib/features";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const single = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const dayText = (date: string) => formatJakartaDate(`${date}T12:00:00+07:00`);

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-slate-600">
            {head.map((title, i) => <th key={title} scope="col" className={`px-3 py-3 font-semibold first:pl-5 last:pr-5 sm:first:pl-6 sm:last:pr-6 ${i ? "text-right" : "text-left"}`}>{title}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((cells, r) => (
            <tr key={r}>
              {cells.map((cell, i) => <td key={i} className={`px-3 py-3 first:pl-5 last:pr-5 sm:first:pl-6 sm:last:pr-6 ${i ? "text-right tabular-nums text-slate-700" : "font-semibold text-slate-900"}`}>{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="px-5 py-6 text-sm text-slate-600 sm:px-6">{children}</p>;

export default async function CctvStaffReportPage({ searchParams }: Props) {
  if (!(await cctvEnabledForRequest())) notFound();
  if (primaryRole(await getCurrentRole()) !== "OWNER") redirect("/no-access");

  const params = await searchParams;
  const today = jakartaDateKey();
  const { from, to } = reportRange(single(params.from), single(params.to), today);
  const [report, staff, moments, sales, digest, employees] = await Promise.all([getPeopleReport(from, to), listStaffProfiles(), listShopMoments(from, to), salesForShopMoments(from, to), salesDigest(from, to), listStaffNames()]);
  const notesPerDay = salesPerDay(sales);
  const presets = [["Hari ini", today], ["7 hari", shiftDate(today, -6)], ["30 hari", shiftDate(today, -29)]] as const;

  const candidates = staff?.filter((p) => p.status === "candidate") ?? [];
  const named = staff?.filter((p) => p.status !== "candidate") ?? [];
  const names = uniqueNames([...employees, ...named.map((p) => p.name)]);
  const notes = report ? setupNotes(report) : [];
  const presence = report?.presence ?? [];
  const unnamed = report?.packing_unnamed;
  const packing = report ? [...report.packing, ...(unnamed?.seen_seconds ? [{ id: 0, name: "Belum bernama", ...unnamed }] : [])] : [];

  return (
    <AppShell>
      <PageContainer>
        <PageHeader
          title="Staf dan customer dari CCTV"
          description={from === to ? dayText(from) : `${dayText(from)} sampai ${dayText(to)}`}
          actions={<Link href="/reports/cctv?tab=anomalies" className="inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 underline underline-offset-4">Kejadian perlu dicek</Link>}
        />

        <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <nav aria-label="Rentang cepat" className="flex gap-2">
            {presets.map(([text, start]) => {
              const active = from === start && to === today;
              return <Link key={text} href={`/reports/cctv/staf?from=${start}&to=${today}`} aria-current={active ? "true" : undefined} className={`inline-flex min-h-11 items-center rounded-sm border px-4 text-sm font-semibold ${active ? "border-brand-700 bg-brand-700 text-white" : "border-neutral-300 bg-white text-neutral-700 hover:bg-brand-50"}`}>{text}</Link>;
            })}
          </nav>
          <form className="grid grid-cols-2 gap-3 sm:flex sm:items-end">
            <label className="text-sm font-semibold text-slate-700">Dari<Input key={from} type="date" name="from" defaultValue={from} max={today} className="mt-1 min-h-11" /></label>
            <label className="text-sm font-semibold text-slate-700">Sampai<Input key={to} type="date" name="to" defaultValue={to} max={today} className="mt-1 min-h-11" /></label>
            <button type="submit" className="col-span-2 min-h-11 rounded-sm border border-neutral-300 bg-white px-4 text-sm font-semibold text-neutral-700 hover:bg-brand-50">Tampilkan</button>
          </form>
        </div>

        {!report || !staff ? (
          <ErrorState message="Laporan CCTV gagal dimuat. Server CCTV tidak menjawab. Muat ulang halaman ini beberapa saat lagi." />
        ) : (
          <div className="grid grid-cols-1 gap-6">
            {notes.length > 0 && (
              <section aria-labelledby="catatan" className="border border-amber-300 bg-amber-50 px-5 py-4 text-sm text-amber-950 sm:px-6">
                <h3 id="catatan" className="font-bold">Angka belum lengkap</h3>
                <ul className="mt-2 list-disc space-y-1 pl-5">{notes.map((note) => <li key={note}>{note}</li>)}</ul>
              </section>
            )}

            <Section title="Wajah yang perlu diberi nama" description="Orang yang terlihat lebih dari 2 jam. Yang tidak diberi nama dihapus otomatis setelah 7 hari. Kalau orangnya sudah ada di daftar, pilih nama yang sama.">
              {candidates.length ? (
                <ul className="divide-y divide-slate-100">
                  {candidates.map((p) => <StaffFaceForm key={p.id} names={names} profile={p} seenText={p.first_seen_at ? `Terlihat sejak ${formatJakartaDateTime(p.first_seen_at)}` : ""} />)}
                </ul>
              ) : <Empty>{watchingText(report)}</Empty>}
            </Section>

            <Section title="Daftarkan karyawan dari foto" description="Tidak perlu menunggu 2 jam. Minta izin orangnya dulu. Setelah dibaca, foto diganti potongan wajahnya saja.">
              <StaffEnrollForm names={names} />
            </Section>

            <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
              <Section title="Customer dilayani per admin" description="Dihitung saat admin berdekatan dengan orang yang bukan staf minimal 15 detik.">
                {report.admins.length ? (
                  <Table head={["Admin", "Customer", "Rata-rata", "Wajah tak terbaca"]} rows={report.admins.map((a) => [a.name, a.served, a.served ? durationText(a.average_seconds) : "-", a.unverified])} />
                ) : <Empty>Belum ada admin yang diberi nama.</Empty>}
                {report.admins.some((a) => a.unverified > 0) && <p className="border-t border-slate-100 px-5 py-3 text-sm text-slate-600 sm:px-6">Wajah tak terbaca: lawan bicaranya bisa jadi rekan kerja, bukan customer.</p>}
              </Section>

              <Section title="Kecepatan packing" description="Jeda antar paket orang yang sama, dari label nota yang terbaca kamera. Waktu mengisi sampai menjahit karung belum bisa diukur terpisah.">
                {report.packing.length ? (
                  <Table head={["Nama", "Paket", "Waktu per paket"]} rows={report.packing.map((p) => [p.name, p.packages ?? 0, p.seconds_per_package ? `sekitar ${durationText(p.seconds_per_package)}` : "Belum cukup data"])} />
                ) : <Empty>Belum ada tim packing yang diberi nama.</Empty>}
                {Boolean(report.packages_unassigned) && <p className="border-t border-slate-100 px-5 py-3 text-sm text-slate-600 sm:px-6">{report.packages_unassigned} dari {report.packages_total} paket tidak dihitung ke siapa pun, karena tidak ada atau lebih dari satu staf packing yang dikenali saat itu.</p>}
              </Section>

              <Section title="Barang di nota" description="Barang yang paling sering muncul di nota SLM pada tanggal ini.">
                {digest.products.length ? (
                  <Table head={["Barang", "Nota", "Jumlah"]} rows={digest.products.map((p) => [p.name, p.notes, `${p.quantity.toLocaleString("id-ID")} ${p.unit}`])} />
                ) : <Empty>Belum ada nota pada tanggal ini.</Empty>}
              </Section>

              <Section title="Waktu menganggur tim packing" description="Terlihat kamera tetapi hampir tidak bergerak 3 menit atau lebih. Di luar jangkauan kamera tidak dihitung.">
                {packing.length ? (
                  <Table head={["Nama", "Menganggur", "Terlihat kamera"]} rows={packing.map((p) => [p.name, durationText(p.idle_seconds), durationText(p.seen_seconds)])} />
                ) : <Empty>Belum ada tim packing yang terlihat pada tanggal ini.</Empty>}
              </Section>
            </div>

            <Section title="Staf terlihat di kamera" description="Dari wajah yang sudah diberi nama. Staf yang membelakangi kamera atau di luar jangkauannya tidak tercatat, jadi ini bukan absensi.">
              {presence.length ? (
                <Table head={["Nama", from === to ? "Pertama" : "Hari", "Terakhir", "Lama per kamera"]} rows={presence.map((p) => [
                  p.name,
                  from === to ? formatJakartaTime(p.first_seen_at) : p.days,
                  <>{from === to ? formatJakartaTime(p.last_seen_at) : formatJakartaDateTimeCompact(p.last_seen_at)}{p.last_camera && <span className="block text-slate-600">{p.last_camera}</span>}</>,
                  p.cameras.length ? <ul>{p.cameras.map((c) => <li key={c.name}>{c.name}: {durationText(c.seconds)}</li>)}</ul> : "Baru terlihat",
                ])} />
              ) : <Empty>Belum ada staf bernama yang terlihat pada tanggal ini.</Empty>}
            </Section>

            <Section title="Foto toko dan nota" description="Foto diambil saat buka, menjelang tutup, dan saat ramai. Kepala orang disamarkan. Foto ramai dibandingkan dengan nota dari 10 menit sebelum sampai 20 menit sesudahnya.">
              {moments === null ? <Empty>Foto toko gagal dimuat dari server CCTV.</Empty> : moments.length ? (
                <ul className="grid grid-cols-1 gap-6 p-5 sm:grid-cols-2 sm:p-6 lg:grid-cols-3">
                  {moments.map((m) => {
                    const near = m.kind === "busy" ? salesAround(m.taken_at, sales) : null;
                    const lines = near ? [`${m.people} orang selain staf`, near.count ? `${near.count} nota, ${formatCurrency(near.total)} (tunai ${formatCurrency(near.cash)})` : near.complete ? "0 nota" : "Belum ada nota, masih ditunggu"] : [];
                    return <ShopMomentCard key={m.id} id={m.id} title={MOMENT_TITLES[m.kind]} place={m.camera?.location || m.camera?.name || "Kamera sudah dihapus"} time={formatJakartaDateTime(m.taken_at)} lines={lines} warning={near?.complete && !near.count ? "Perlu dicek: ramai tanpa nota" : null} />;
                  })}
                </ul>
              ) : <Empty>Belum ada foto pada tanggal ini.</Empty>}
            </Section>

            <Section title="Per hari" description="Melihat toko: berhenti di depan toko lebih dari 5 detik. Nota: nota SLM yang tidak dibatalkan.">
              <Table head={["Tanggal", "Customer dilayani", "Melihat toko", "Nota"]} rows={[...report.days].reverse().map((d) => [dayText(d.date), ...(d.has_data ? [d.served, d.storefront] : ["Tidak ada data", "Tidak ada data"]), notesPerDay.get(d.date) ?? 0])} />
            </Section>

            <Section title="Daftar staf" description="Menghapus staf juga menghapus wajah dan catatannya.">
              {named.length ? (
                <ul className="divide-y divide-slate-100">{named.map((p) => <StaffFaceForm key={`${p.id}-${p.name}-${p.role}-${p.status}`} names={names} profile={p} seenText="" />)}</ul>
              ) : <Empty>Belum ada staf. Daftarkan dari foto, atau beri nama wajah yang muncul di halaman ini.</Empty>}
            </Section>
          </div>
        )}
      </PageContainer>
    </AppShell>
  );
}
