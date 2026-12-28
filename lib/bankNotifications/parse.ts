/** Aplikasi bank yang notifikasinya boleh diteruskan HP. Sama dengan daftar di aplikasi Android SLM. */
export const BANK_PACKAGES: Record<string, string> = {
  "com.bca.mybca.omni.android": "myBCA",
  "com.bca": "BCA mobile",
};

export function bankAppLabel(packageName: string) {
  return BANK_PACKAGES[packageName] ?? packageName;
}

export function isAllowedBankPackage(packageName: string) {
  const extra = (process.env.BANK_NOTIFICATION_PACKAGES ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  return packageName in BANK_PACKAGES || extra.includes(packageName);
}

/** OTP, PIN, dan kata sandi tidak pernah disimpan, walau datang dari aplikasi bank. */
const SENSITIVE = /\b(otp|pin|password|kata ?sandi)\b|kode (verifikasi|otp|aktivasi|rahasia|keamanan)|jangan (berikan|bagikan|sebarkan)/i;
const INCOMING = /\b(masuk|diterima|terima|menerima|kredit|received|incoming)\b/i;
const OUTGOING = /\b(keluar|debit|tarik tunai|top ?up|purchase|pembelian|dibayar|berhasil (transfer|dikirim|membayar)|transfer berhasil)\b/i;
const CLEARLY_OUT = /\b(keluar|debit|tarik tunai)\b/i;

export type ParsedBankNotification = {
  sensitive: boolean;
  amount: number | null;
  direction: "masuk" | "keluar" | "lain";
  senderName: string | null;
};

/** "1.250.000", "1.250.000,00", "1,250,000.00", "50000" -> angka rupiah. */
export function parseRupiah(raw: string): number | null {
  const value = raw.trim().replace(/[.,]$/, "");
  if (!/^\d[\d.,]*$/.test(value)) return null;
  const lastDot = value.lastIndexOf(".");
  const lastComma = value.lastIndexOf(",");
  let normalized: string;
  if (lastDot >= 0 && lastComma >= 0) {
    const decimal = lastDot > lastComma ? "." : ",";
    const thousand = decimal === "." ? "," : ".";
    normalized = value.split(thousand).join("").replace(decimal, ".");
  } else {
    const sep = lastDot >= 0 ? "." : lastComma >= 0 ? "," : "";
    if (!sep) normalized = value;
    else {
      const parts = value.split(sep);
      const tail = parts[parts.length - 1];
      // Satu pemisah dengan 1-2 angka di belakang = desimal; selain itu pemisah ribuan.
      normalized = parts.length === 2 && tail.length <= 2 ? `${parts[0]}.${tail}` : parts.join("");
    }
  }
  const amount = Number(normalized);
  return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : null;
}

export function parseBankNotification(title: string | null | undefined, text: string | null | undefined): ParsedBankNotification {
  const full = `${title ?? ""}\n${text ?? ""}`.replace(/\s+/g, " ").trim();
  const sensitive = SENSITIVE.test(full);
  const match = full.match(/(?:Rp|IDR)\.?\s*(\d[\d.,]*)/i);
  const amount = match ? parseRupiah(match[1]) : null;
  // "Pembayaran QRIS diterima" = uang masuk bagi penjual; kata keluar/debit selalu berarti uang keluar.
  const direction = CLEARLY_OUT.test(full) ? "keluar" : INCOMING.test(full) ? "masuk" : OUTGOING.test(full) ? "keluar" : "lain";
  const sender = full.match(/\bdari\s+([A-Za-z][A-Za-z .'-]{1,60}?)(?=\s+(?:ke|sebesar|senilai|Rp|IDR|pada|tgl|tanggal|di|via|ref)\b|[.,;:(]|$)/i);
  const senderName = sender ? sender[1].trim().replace(/\s+/g, " ") : null;
  return { sensitive, amount, direction, senderName: senderName && !/^(rekening|bca|bank)$/i.test(senderName) ? senderName : null };
}
