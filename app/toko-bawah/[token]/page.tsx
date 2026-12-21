import type { Metadata } from "next";
import { TokoBawahFillForm } from "@/components/tokoBawah/TokoBawahFillForm";
import { listOpenRequests } from "@/lib/tokoBawah/store";
import { isValidTokoBawahToken } from "@/lib/tokoBawah/settings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pesanan toko atas", robots: { index: false, follow: false } };

/** Halaman toko bawah dari link WhatsApp (tanpa login). Hanya barang dan jumlah, tanpa harga. */
export default async function TokoBawahLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const valid = await isValidTokoBawahToken(token);
  const requests = valid ? (await listOpenRequests()).map(({ salesRecordId: _sale, notified: _n, createdAt: _c, ...row }) => row) : [];
  return (
    <main className="mx-auto min-h-screen max-w-2xl bg-slate-50 px-4 py-6">
      <h1 className="text-xl font-bold text-slate-900">Pesanan dari toko atas</h1>
      {valid ? (
        <div className="mt-4">
          <TokoBawahFillForm requests={requests} endpoint={`/api/toko-bawah/link/${token}`} askName />
        </div>
      ) : (
        <p className="mt-4 rounded-xl border border-slate-200 bg-white px-4 py-6 text-slate-900">Link ini tidak berlaku lagi. Minta link baru ke toko atas.</p>
      )}
    </main>
  );
}
