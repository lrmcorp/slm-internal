import { z } from "zod";
import { jakartaTimestampFromLocal } from "@/lib/date/jakarta";

const date = z.string().refine((value) => !Number.isNaN(Date.parse(value)), "Tanggal tidak valid");
const manualProductSchema = z.object({
  sku: z.string().trim().min(1, "Kode produk manual wajib diisi").max(80),
  name: z.string().trim().min(1, "Nama produk manual wajib diisi").max(150),
  productCategoryId: z.coerce.number().int().positive("Kategori ERP wajib dipilih").optional(),
  uomId: z.coerce.number().int().positive("Satuan ERP wajib dipilih").optional(),
  brandCode: z.string().trim().max(80).optional(),
  costPrice: z.preprocess((value) => value === "" || Number.isNaN(value) ? 0 : value, z.coerce.number().min(0, "Harga modal tidak boleh negatif").default(0)).optional(),
  sellingPrice: z.preprocess((value) => value === "" || Number.isNaN(value) ? 0 : value, z.coerce.number().min(0, "Harga jual tidak boleh negatif").default(0)).optional(),
  description: z.string().trim().max(500).optional(),
  /** Untuk barang baru di Master Barang SLM (bukan ERP). */
  unit: z.string().trim().max(30).optional(),
  category: z.string().trim().max(120).optional()
});
export const penjualanSchema = z.object({
  saleDate: date,
  transactionAt: z.string().refine((value) => !Number.isNaN(Date.parse(value)), "Tanggal dan jam transaksi tidak valid").optional(),
  deliveryAt: z.string().optional(),
  tipeId: z.string().trim().min(1, "Tipe wajib dipilih").default("W"),
  tipeCodeSnapshot: z.string().trim().default("W"),
  tipeNameSnapshot: z.string().trim().default("W"),
  rekeningId: z.string().trim().max(150).optional(),
  rekeningNameSnapshot: z.string().trim().max(150).optional(),
  customerName: z.preprocess((value) => !String(value ?? "").trim() ? "Walk In" : value, z.string().trim().max(150)),
  customerPhone: z.string().trim().max(25).optional(),
  customerLocation: z.preprocess((value) => !String(value ?? "").trim() ? "Toko" : value, z.string().trim().max(200)),
  deliveryDate: z.string().optional(),
  shippingMethod: z.preprocess((value) => !String(value ?? "").trim() ? "di Tempat" : value, z.string().trim().max(100)),
  paymentMethod: z.enum(["Cash", "TF", "Tempo", "Other", "Split"], { message: "Pilih metode pembayaran" }),
  /** Split: nominal Cash; sisanya TF ke rekeningId. */
  splitCashAmount: z.preprocess((value) => value === "" || value === undefined || Number.isNaN(value) ? 0 : value, z.coerce.number().finite().min(0, "Nominal Cash tidak boleh negatif")).optional(),
  /** Diskon nota (form): dibagi ke barang sebelum dikirim ke server. */
  orderDiscount: z.preprocess((value) => value === "" || value === undefined || Number.isNaN(value) ? 0 : value, z.coerce.number().finite().min(0, "Diskon tidak boleh negatif")).optional(),
  orderDiscountType: z.enum(["amount", "percent"]).optional(),
  dueDate: z.string().optional(),
  initialPaymentAmount: z.preprocess((value) => value === "" || value === undefined || Number.isNaN(value) ? 0 : value, z.coerce.number().finite().min(0, "Pembayaran awal tidak boleh negatif")).default(0),
  initialPaymentMethod: z.enum(["Cash", "TF", "Other"]).optional(),
  initialPaymentRekeningId: z.string().trim().max(150).optional(),
  initialPaymentRekeningNameSnapshot: z.string().trim().max(150).optional(),
  initialPaymentNotes: z.string().trim().max(1000).optional(),
  isPreOrder: z.boolean().optional(),
  dpProofUrl: z.string().trim().max(500).refine((value) => !value || value.startsWith("/") || /^https?:\/\//i.test(value), "Tautan bukti DP tidak valid").optional(),
  transferAccount: z.string().trim().max(150).optional(),
  notes: z.string().trim().max(1000).optional(),
  isTestTransaction: z.boolean().optional(),
  isDraft: z.boolean().optional(),
  clientRequestId: z.string().trim().max(100).optional(),
  allowDuplicate: z.boolean().optional(),
  items: z.array(z.object({
    productRef: z.string().trim().min(1, "Kode atau nama barang wajib diisi").max(150),
    productId: z.string().trim().max(50).optional(),
    productInputMode: z.enum(["erp", "manual"]).default("erp").optional(),
    manualProduct: manualProductSchema.optional(),
    warehouseId: z.string().trim().max(80).optional(),
    warehouseNameSnapshot: z.string().trim().max(150).optional(),
    rackId: z.string().trim().max(80).optional(),
    rackNameSnapshot: z.string().trim().max(150).optional(),
    unitSnapshot: z.string().trim().max(50).optional(),
    uomIdSnapshot: z.coerce.number().int().positive().optional(),
    quantity: z.coerce.number().positive("Quantity harus lebih dari 0"),
    unitPrice: z.coerce.number().min(0, "Harga satuan tidak boleh negatif"),
    discount: z.preprocess((value) => value === "" || Number.isNaN(value) ? 0 : value, z.coerce.number().min(0, "Diskon tidak boleh negatif")).default(0),
    /** Form: diskon barang dalam rupiah (bawaan) atau persen. Server selalu menerima rupiah. */
    discountType: z.enum(["amount", "percent"]).optional(),
    /** Ambil dari toko bawah: hanya boleh untuk barang yang stoknya 0 (dicek server). */
    fromTokoBawah: z.boolean().optional()
  })).min(1, "Minimal satu barang diperlukan")
}).superRefine((data, ctx) => {
  // Satu kode barang cukup satu baris; tambahan jumlah diisi di qty baris yang sudah ada.
  const firstRowByCode = new Map<string, number>();
  data.items.forEach((item, index) => {
    const maxDiscount = item.discountType === "percent" ? 100 : item.quantity * item.unitPrice;
    if (!data.isDraft && item.discount > maxDiscount + 0.01) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Diskon tidak boleh melebihi harga barang", path: ["items", index, "discount"] });
    }
  });
  data.items.forEach((item, index) => {
    const code = (item.productRef || "").trim().toUpperCase();
    if (!code) return;
    const first = firstRowByCode.get(code);
    if (first === undefined) {
      firstRowByCode.set(code, index);
      return;
    }
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Kode ${item.productRef.trim()} sudah ada di baris ${first + 1}. Tambahkan qty di baris itu.`, path: ["items", index, "productRef"] });
  });
  if (data.deliveryDate && Number.isNaN(Date.parse(data.deliveryDate))) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Tanggal kirim tidak valid", path: ["deliveryDate"] });
  }
  if (data.deliveryAt) {
    try {
      const transactionAt = jakartaTimestampFromLocal(data.transactionAt || `${data.saleDate}T00:00`);
      const deliveryAt = jakartaTimestampFromLocal(data.deliveryAt);
      if (deliveryAt < transactionAt) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Tanggal dan jam kirim tidak boleh sebelum waktu transaksi", path: ["deliveryAt"] });
    } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Tanggal dan jam kirim tidak valid", path: ["deliveryAt"] });
    }
  }
  if (!data.isDraft && data.paymentMethod === "Split") {
    if (!data.rekeningId) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Pilih rekening tujuan TF untuk Split", path: ["rekeningId"] });
    if (!(Number(data.splitCashAmount) > 0)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Isi nominal Cash untuk Split", path: ["splitCashAmount"] });
  }
  if (!data.isDraft && data.paymentMethod === "TF" && !data.rekeningId && !data.transferAccount) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Pilih rekening penerima untuk TF", path: ["rekeningId"] });
  }
  if (!data.isDraft && data.paymentMethod === "Tempo") {
    if (!data.dueDate || Number.isNaN(Date.parse(data.dueDate))) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Tanggal jatuh tempo wajib diisi untuk Tempo", path: ["dueDate"] });
    if (!data.customerName || data.customerName === "Walk In") ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Nama customer wajib untuk Tempo", path: ["customerName"] });
    const total = data.items.reduce((sum, item) => sum + item.quantity * item.unitPrice - item.discount, 0);
    if (data.initialPaymentAmount >= total && total > 0) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Pembayaran awal harus lebih kecil dari total. Gunakan Cash atau TF jika langsung lunas.", path: ["initialPaymentAmount"] });
    if (data.initialPaymentAmount > 0 && !data.initialPaymentMethod) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Pilih metode pembayaran awal", path: ["initialPaymentMethod"] });
    if (data.initialPaymentAmount > 0 && !data.initialPaymentRekeningId) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Pilih rekening penerima pembayaran awal", path: ["initialPaymentRekeningId"] });
  } else if (!data.isDraft && data.initialPaymentAmount > 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Pembayaran awal hanya tersedia untuk transaksi Tempo", path: ["initialPaymentAmount"] });
  }
});
export type PenjualanInput = z.infer<typeof penjualanSchema> & {
  /** Diisi server untuk metode Split (bukan dari form). */
  paymentSplits?: import("@/lib/types/sales").SalePaymentSplit[];
};
