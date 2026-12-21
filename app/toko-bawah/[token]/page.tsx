import type { Metadata } from "next";
import Link from "next/link";
import { TokoBawahFillForm } from "@/components/tokoBawah/TokoBawahFillForm";
import { TokoBawahInvoiceForm } from "@/components/tokoBawah/TokoBawahInvoiceForm";
import { listOpenRequests, listUninvoicedShipments } from "@/lib/tokoBawah/store";
import { isValidTokoBawahToken } from "@/lib/tokoBawah/settings";
import { cookies } from "next/headers";
import { LOCAL_SESSION_COOKIE, readSessionToken } from "@/lib/auth/sessionToken";
import { LogoutButton } from "@/components/layout/LogoutButton";

async function loggedInTokoBawah() {
  try {
    return readSessionToken((await cookies()).get(LOCAL_SESSION_COOKIE)?.value)?.role === "TOKO_BAWAH";
  } catch {
    return false;
  }
}

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pesanan toko atas", robots: { index: false, follow: false } };

/** Halaman toko bawah dari link WhatsApp (tanpa login): surat jalan dan invoice. Tanpa harga. */
export default async function TokoBawahLinkPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams?: Promise<{ tab?: string }> }) {
  const { token } = await params;
  const tab = (await searchParams)?.tab === "invoice" ? "invoice" : "pesanan";
  const valid = await isValidTokoBawahToken(token);
  if (!valid) {
    return (
      <main className="mx-auto min-h-screen max-w-2xl bg-slate-50 px-4 py-6">
        <h1 className="text-xl font-bold text-slate-900">Pesanan dari toko atas</h1>
        <p className="mt-4 rounded-xl border border-slate-200 bg-white px-4 py-6 text-slate-900">Link ini tidak berlaku lagi. Minta link baru ke toko atas.</p>
      </main>
    );
  }
  const [requests, shipments, account] = await Promise.all([listOpenRequests(), listUninvoicedShipments(), loggedInTokoBawah()]);
  const tabs = [
    { key: "pesanan", label: "Surat jalan", count: requests.length, href: `/toko-bawah/${token}` },
    { key: "invoice", label: "Invoice", count: shipments.length, href: `/toko-bawah/${token}?tab=invoice` }
  ];
  return (
    <main className="mx-auto min-h-screen max-w-2xl bg-slate-50 px-4 pt-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-slate-900">Pesanan dari toko atas</h1>
        {account && <LogoutButton label="Keluar" className="min-h-11 items-center rounded-lg px-3 text-sm" />}
      </div>
      <nav aria-label="Bagian" className="my-4 grid grid-cols-2 gap-1 rounded-xl bg-slate-200/70 p-1">
        {tabs.map((item) => (
          <Link key={item.key} href={item.href} aria-current={tab === item.key ? "page" : undefined}
            className={`flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700 ${tab === item.key ? "bg-white text-slate-900 shadow-sm" : "text-slate-800 hover:text-slate-950"}`}>
            {item.label}
            <span className="rounded-full bg-slate-900/10 px-2 text-xs tabular-nums">{item.count}</span>
          </Link>
        ))}
      </nav>
      {tab === "pesanan" ? (
        <TokoBawahFillForm
          requests={requests.map((row) => ({ id: row.id, transactionNumber: row.transactionNumber, customerName: row.customerName, productRef: row.productRef, productName: row.productName, unit: row.unit, requestedQty: row.requestedQty }))}
          endpoint={`/api/toko-bawah/link/${token}`}
          askName
        />
      ) : (
        <TokoBawahInvoiceForm
          shipments={shipments.map((row) => ({
            id: row.id, photoUrl: row.photoUrl, createdAt: row.createdAt,
            requests: row.requests.map((r) => ({ id: r.id, customerName: r.customerName, productRef: r.productRef, productName: r.productName, unit: r.unit, suppliedQty: r.suppliedQty }))
          }))}
          endpoint={`/api/toko-bawah/link/${token}/invoice`}
          askName
        />
      )}
    </main>
  );
}
