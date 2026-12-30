export const STAFF_ROLES = { admin: "Admin", packing: "Packing", other: "Staf lain" } as const;
export type StaffRole = keyof typeof STAFF_ROLES;

/** Foto unggahan Owner: menunggu dibaca AI, atau alasan kenapa tidak bisa dipakai. */
export const ENROLL_TEXT = {
  enrolling: "Foto sedang dibaca AI, biasanya kurang dari 1 menit di jam kerja CCTV.",
  no_face: "Wajah tidak ditemukan di foto. Hapus, lalu unggah foto yang lebih dekat dan terang.",
  many_faces: "Ada lebih dari satu orang di foto. Hapus, lalu unggah foto satu orang saja.",
  bad_photo: "Foto tidak bisa dibuka. Hapus, lalu unggah foto lain.",
} as const;
export type EnrollStatus = keyof typeof ENROLL_TEXT;

export type StaffProfile = { id: number; name: string | null; role: StaffRole | null; status: "candidate" | "active" | EnrollStatus; first_seen_at: string | null };

export type StaffPresence = {
  id: number;
  name: string;
  first_seen_at: string;
  last_seen_at: string;
  last_camera: string | null;
  days: number;
  cameras: { name: string; seconds: number }[];
};

export type PeopleReport = {
  from: string;
  to: string;
  admins: { id: number; name: string; served: number; unverified: number; average_seconds: number }[];
  packing: { id: number; name: string; seen_seconds: number; idle_seconds: number; packages?: number; seconds_per_package?: number | null }[];
  packing_unnamed: { seen_seconds: number; idle_seconds: number };
  /** Tidak ada bila server CCTV belum diperbarui. */
  presence?: StaffPresence[];
  /** Tiga angka ini tidak ada bila server CCTV belum diperbarui. */
  served_total?: number;
  packages_total?: number;
  packages_unassigned?: number;
  storefront_total: number;
  days: { date: string; served: number; storefront: number; has_data: boolean }[];
  has_events: boolean;
  candidates: number;
  system: {
    last_seen_at: string | null;
    faces_ready: boolean;
    /** Tidak ada bila server CCTV belum diperbarui. */
    watching?: { faces: number; longest_minutes: number } | null;
    cameras: { id: number; name: string; location: string | null; watched: boolean; storefront_zone: boolean; packing_area: boolean; path_ready: boolean; guard_ready: boolean }[];
  };
};

export type SalesDigest = { notes: number; products: { name: string; unit: string; notes: number; quantity: number }[] };

export function durationText(seconds: number) {
  if (seconds < 60) return `${Math.round(seconds)} detik`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} menit`;
  return minutes % 60 ? `${Math.floor(minutes / 60)} jam ${minutes % 60} menit` : `${minutes / 60} jam`;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86_400_000;

export function shiftDate(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/** Tanggal dari URL; yang salah, terbalik, atau lebih dari 93 hari diganti rentang yang diterima server CCTV. */
export function reportRange(from: string | undefined, to: string | undefined, today: string) {
  const valid = (value?: string) => Boolean(value && DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && shiftDate(value, 0) === value);
  const end = valid(to) ? to! : today;
  const start = valid(from) ? from! : end;
  if (start > end) return { from: end, to: end };
  return { from: start < shiftDate(end, -92) ? shiftDate(end, -92) : start, to: end };
}

/** Hal yang membuat angka laporan kosong atau tidak lengkap, dalam bahasa yang bisa langsung dikerjakan. */
export function setupNotes(report: PeopleReport, now = Date.now()): string[] {
  const { system } = report;
  const notes: string[] = [];
  const cameras = system.cameras;
  if (!system.last_seen_at || now - Date.parse(system.last_seen_at) > 15 * 60_000) {
    notes.push("Program laporan staf di server CCTV sedang tidak aktif, jadi angka terbaru belum masuk.");
  } else {
    const missing = cameras.filter((c) => !c.watched);
    if (missing.length) notes.push(`Belum ada gambar dari ${missing.map((c) => c.name).join(", ")}. Di luar jam kerja ini wajar. Di jam kerja, cek komputer toko dan internetnya.`);
    if (!system.faces_ready) notes.push("Pengenalan wajah belum siap. Customer per admin belum bisa dihitung.");
  }
  if (cameras.length && !cameras.some((c) => c.storefront_zone)) notes.push('Zona "Depan toko" belum digambar, jadi orang yang melihat toko belum dihitung.');
  if (cameras.length && !cameras.some((c) => c.packing_area) && !report.packing.length) notes.push('Zona "Area packing yang terlihat" belum digambar dan belum ada staf Packing yang diberi nama, jadi waktu menganggur belum dihitung.');
  if (cameras.length && !cameras.some((c) => c.path_ready)) notes.push('Batas toko dan jalur pengemasan masih seluruh gambar atau belum disetujui. Barang yang keluar tanpa lewat packing belum bisa terdeteksi.');
  if (cameras.length && !cameras.some((c) => c.guard_ready)) notes.push("Jaga area terlarang belum aktif di kamera mana pun.");
  return notes;
}

/** Keadaan AI saat belum ada wajah yang menunggu nama. */
export function watchingText({ system }: PeopleReport, now = Date.now()): string {
  if (!system.last_seen_at || now - Date.parse(system.last_seen_at) > 15 * 60_000) return "AI sedang tidak aktif, jadi belum ada wajah yang dipantau.";
  const cameras = system.cameras.filter((c) => c.watched).length;
  const start = `AI membaca ${cameras} kamera.`;
  if (!system.watching) return `${start} Belum ada wajah yang terlihat lebih dari 2 jam.`;
  if (!system.watching.faces) return `${start} Belum ada wajah yang cukup jelas.`;
  return `${start} ${system.watching.faces} wajah sedang dipantau, yang terlama sudah ${durationText(system.watching.longest_minutes * 60)} dari 2 jam.`;
}

/** Isi notifikasi laporan CCTV, satu baris per hal. sales null bila nota gagal dibaca. */
export function dailyReportText(report: PeopleReport, sales: SalesDigest | null = null) {
  const lines: string[] = [];
  if (!report.has_events) lines.push("CCTV belum mengirim data hari ini. Cek komputer toko dan internetnya.");
  const served = report.served_total ?? report.admins.reduce((sum, a) => sum + a.served, 0);
  if (report.has_events) {
    const names = report.admins.map((a) => `${a.name} ${a.served}`).join(", ");
    lines.push(names ? `Customer dilayani: ${served} (${names}).` : "Customer dilayani belum terhitung: belum ada admin yang diberi nama.");
  }
  if (report.storefront_total) lines.push(`${report.storefront_total} orang melihat toko lebih dari 5 detik.`);
  if (sales) {
    const top = sales.products.slice(0, 3).map((p) => p.name).join(", ");
    lines.push(`Nota: ${sales.notes}.${top ? ` Barang tersering: ${top}.` : ""}`);
  }
  if (report.packages_total) {
    const people = report.packing.filter((p) => p.packages).map((p) => `${p.name} ${p.packages}${p.seconds_per_package ? ` (sekitar ${durationText(p.seconds_per_package)} per paket)` : ""}`);
    lines.push(`Paket: ${report.packages_total}.${people.length ? ` ${people.join(", ")}.` : ""}`);
  }
  const packing = [...report.packing, report.packing_unnamed];
  const seen = packing.reduce((sum, p) => sum + p.seen_seconds, 0);
  if (seen) lines.push(`Packing menganggur ${durationText(packing.reduce((sum, p) => sum + p.idle_seconds, 0))} dari ${durationText(seen)} terlihat kamera.`);
  return lines.join("\n");
}
