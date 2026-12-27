import { toEvidenceProxyUrl } from "@/lib/cctv/evidenceUrl";

/**
 * Helper utilities for parsing and serializing Delivery Order receipt photos.
 * Guarantees 100% backward-compatibility between legacy single-URL strings
 * and new multi-URL JSON array strings.
 */

export function sanitizeReceiptPhotoUrl(url: string | null | undefined): string | null {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  return toEvidenceProxyUrl(trimmed);
}

export function parseReceiptPhotos(
  raw: string | string[] | null | undefined
): string[] {
  if (!raw) return [];

  if (Array.isArray(raw)) {
    return raw
      .map((item) => (typeof item === "string" ? sanitizeReceiptPhotoUrl(item) : ""))
      .filter((url): url is string => Boolean(url));
  }

  const trimmed = raw.trim();
  if (!trimmed) return [];

  // Check if it's formatted as a JSON array
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) => (typeof item === "string" ? sanitizeReceiptPhotoUrl(item) : ""))
          .filter((url): url is string => Boolean(url));
      }
    } catch {
      // Fallback to single string if JSON parse fails
    }
  }

  // Single URL string fallback
  const sanitized = sanitizeReceiptPhotoUrl(trimmed);
  return sanitized ? [sanitized] : [];
}

export function serializeReceiptPhotos(photos: string[]): string {
  const cleanPhotos = photos
    .map((p) => (typeof p === "string" ? p.trim() : ""))
    .filter((url) => Boolean(url));

  if (cleanPhotos.length === 0) return "";
  if (cleanPhotos.length === 1) return cleanPhotos[0];

  return JSON.stringify(cleanPhotos);
}

export function getFirstReceiptPhoto(
  raw: string | string[] | null | undefined
): string | undefined {
  const photos = parseReceiptPhotos(raw);
  return photos.length > 0 ? photos[0] : undefined;
}

/** Foto CCTV terbaru menggantikan foto CCTV lama saja; foto yang diunggah petugas tetap ada. */
export function mergeCctvReceiptPhoto(existing: string | null | undefined, cctvPhoto: string): string {
  const isCctv = (url: string) => url.startsWith("/api/cctv/evidence") || url.includes("/cctv-pack-");
  const staffPhotos = parseReceiptPhotos(existing).filter((url) => !isCctv(url) && url !== cctvPhoto);
  return serializeReceiptPhotos([...staffPhotos, cctvPhoto]);
}
