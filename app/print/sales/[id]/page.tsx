import { PrintPreviewPage } from "@/components/print/PrintPreviewPage";
import { requirePermission } from "@/lib/auth/requirePermission";
import { getCurrentUser } from "@/lib/auth/session";
import { getSalesRecordForUser } from "@/lib/sales/access";
import { notFound, redirect } from "next/navigation";
import { canPrintSale } from "@/lib/sales/printApproval";

export const dynamic = "force-dynamic";

export default async function SalesPrintPage({
  params,
  searchParams
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ auto?: string }>;
}) {
  await requirePermission(["reports.view", "penjualan.create"]);
  const { id } = await params;
  const user = await getCurrentUser();
  const sale = await getSalesRecordForUser(id, user);
  if (!sale) notFound();
  // Admin: nota hari sebelumnya butuh izin Owner sebelum dicetak.
  if (!(await canPrintSale(user, sale))) redirect(`/penjualan/izin-cetak?sale=${encodeURIComponent(id)}`);
  const { auto } = await searchParams;

  return <PrintPreviewPage kind="sales" id={id} title="Cetak Penjualan" autoPrint={auto === "1"} />;
}
