/** Kunci akses server CCTV tidak boleh ikut tersimpan atau terkirim ke browser; proxy /api/cctv/evidence menambahkannya di server. */
export function stripCctvToken(url: string): string {
  const [beforeHash] = url.split("#");
  const cut = beforeHash.indexOf("?");
  if (cut < 0) return url;
  const query = beforeHash.slice(cut + 1).split("&").filter((part) => part && !/^token=/i.test(part));
  return beforeHash.slice(0, cut) + (query.length ? `?${query.join("&")}` : "");
}

/** Alamat foto bukti CCTV menjadi alamat proxy SLM tanpa kunci. Alamat lain dikembalikan apa adanya. */
export function toEvidenceProxyUrl(url: string): string {
  if (url.startsWith("/api/cctv/evidence")) {
    const params = new URLSearchParams(url.split("?")[1] ?? "");
    const inner = params.get("url");
    if (inner && /token=/i.test(inner)) return `/api/cctv/evidence?url=${encodeURIComponent(stripCctvToken(inner))}`;
    return stripCctvToken(url);
  }
  if (
    /^https?:\/\/(localhost|127\.0\.0\.1):8000/.test(url) ||
    /^https?:\/\/[^/]+(:8000\/labels|\/api\/v1\/slm\/evidence)\//.test(url) ||
    url.startsWith("/labels/") ||
    url.startsWith("/api/v1/slm/evidence")
  ) {
    return `/api/cctv/evidence?url=${encodeURIComponent(stripCctvToken(url))}`;
  }
  return url;
}

/** Salin data kiriman CCTV tanpa kunci di alamat mana pun di dalamnya. */
export function withoutCctvTokens<T>(value: T): T {
  if (typeof value === "string") return (/^(https?:\/\/|\/)/.test(value) ? stripCctvToken(value) : value) as T;
  if (Array.isArray(value)) return value.map(withoutCctvTokens) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withoutCctvTokens(v)])) as T;
  return value;
}
