import { getSalesRecordForUser } from "@/lib/sales/access";
import { can } from "@/lib/auth/roles";
import { getCurrentUser } from "@/lib/auth/session";
import { formatSaleDotMatrix, toEscPosPrn } from "@/lib/print/dotMatrix";
import { tempoPrintsAsInvoiceForRequest } from "@/lib/print/tempoPrintMode";
import { listAllRekeningAccounts } from "@/lib/business/masterData";
import { salesRekeningLabel } from "@/lib/sales/rekening";
import { recordSalesPrintLog } from "@/lib/sales/store";
import { canPrintSale } from "@/lib/sales/printApproval";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  const role = user.role;
  if (!can(role, "reports.view") && !can(role, "penjualan.create")) {
    return Response.json(
      { success: false, message: "Tidak punya akses cetak penjualan." },
      { status: 403 },
    );
  }
  const { id } = await params;
  const sale = await getSalesRecordForUser(id, user);
  if (!sale)
    return Response.json(
      { success: false, message: "Transaksi penjualan tidak ditemukan." },
      { status: 404 },
    );
  if (!(await canPrintSale(user, sale)))
    return Response.json(
      { success: false, message: "Nota hari sebelumnya butuh izin cetak dari Owner." },
      { status: 403 },
    );

  // Catat siapa yang memencet tombol cetak / mengakses print nota penjualan
  const printUserName = user.name || user.id || "Petugas";
  await recordSalesPrintLog(id, printUserName).catch(() => null);
  const rekeningNameSnapshot = salesRekeningLabel(
    sale,
    await listAllRekeningAccounts(),
  );
  const url = new URL(request.url);
  const layout =
    url.searchParams.get("layout") === "double" ? "double" : "single";
  const maxSingle =
    parseInt(url.searchParams.get("max_single") || "14", 10) || 14;
  const maxMulti =
    parseInt(url.searchParams.get("max_multi") || "18", 10) || 18;
  const unitFormat =
    url.searchParams.get("unit_format") === "full" ? "full" : "short";
  const showTearLine = url.searchParams.get("tear_line") !== "0";
  const text = formatSaleDotMatrix(
    { ...sale, rekeningNameSnapshot },
    {
      showTransactionNumber: role === "OWNER",
      itemLayout: layout,
      maxItemsSinglePage: maxSingle,
      maxItemsMultiPage: maxMulti,
      unitFormat,
      showTearLine,
      tempoAsInvoice: tempoPrintsAsInvoiceForRequest(request),
    },
  );
  const isPrn = url.searchParams.get("format") === "prn";
  return new Response(isPrn ? toEscPosPrn(text) : text, {
    headers: {
      "content-type": isPrn
        ? "application/octet-stream"
        : "text/plain; charset=utf-8",
      ...(isPrn
        ? { "content-disposition": `attachment; filename="sales-${id}.prn"` }
        : {}),
    },
  });
}
