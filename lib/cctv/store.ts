import "server-only";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { prisma } from "@/lib/db/prisma";
import { toEvidenceProxyUrl } from "@/lib/cctv/evidenceUrl";
import { getCctvSystemStatus } from "@/lib/cctv/client";
import { jakartaDateKey } from "@/lib/date/jakarta";

/** Kejadian yang dihitung sebagai anomali di dashboard dan laporan: anomali meja packing dan orang di area terlarang. */
const CCTV_ALERT_EVENT_TYPES = ["anomaly", "restricted_entry"];

/**
 * Kejadian kesehatan sistem (kamera/worker terputus, disk). Bukan hasil pencocokan paket, jadi tidak tampil
 * di tabel packing dan tidak dihitung "perlu ditinjau"; tetap bisa dilihat lewat filter Event.
 */
export const CCTV_SYSTEM_EVENT_TYPES = ["camera_offline", "worker_offline", "disk_space_warning"];

export function sanitizeCctvEvidenceUrl(url: string | null | undefined): string | null {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  // 1. Jika URL lokal /uploads/
  if (trimmed.startsWith("/uploads/")) {
    const fullPath = join(process.cwd(), "public", trimmed);
    if (!existsSync(fullPath)) {
      return null;
    }
    return trimmed;
  }

  return toEvidenceProxyUrl(trimmed);
}

export const sanitizeLocalPhotoUrl = sanitizeCctvEvidenceUrl;

export function parseDateFilterRange(from?: string, to?: string): { gte?: Date; lte?: Date } | null {
  if (!from && !to) return null;
  const range: { gte?: Date; lte?: Date } = {};
  if (from) {
    const fromDate = new Date(`${from}T00:00:00+07:00`);
    if (!isNaN(fromDate.getTime())) {
      range.gte = fromDate;
    }
  }
  if (to) {
    const toDate = new Date(`${to}T23:59:59+07:00`);
    if (!isNaN(toDate.getTime())) {
      range.lte = toDate;
    }
  }
  if (!range.gte && !range.lte) return null;
  return range;
}

/**
 * "Hari ini" menurut jam Jakarta (00.00–23.59 WIB). Server berjalan di UTC, jadi setHours(0) memotong hari
 * pada 07.00 WIB dan paket yang dipacking dini hari tidak terhitung hari ini.
 */
export function jakartaTodayRange(now: Date = new Date()) {
  const gte = new Date(`${jakartaDateKey(now)}T00:00:00.000+07:00`);
  return { gte, lte: new Date(gte.getTime() + 24 * 60 * 60 * 1000 - 1) };
}

export function getPackingDateCondition(range: { gte?: Date; lte?: Date }) {
  return {
    OR: [
      { packingCompletedAt: range },
      { packingCompletedAt: null, createdAt: range },
    ],
  };
}

/**
 * Satu arti "selesai packing" untuk kartu, dashboard, filter, dan laporan. Scan QR dicatat sebagai
 * "invoice_captured" walau packing-nya selesai; "packing_completed" hanya dari kiriman jenis lama.
 */
export const PACKED_CONDITION = {
  OR: [
    { eventType: "packing_completed" },
    { eventType: "invoice_captured", packingCompletedAt: { not: null } },
    { eventType: "invoice_captured", salesRecord: { is: { doPackingStatus: "sudah" } } },
  ],
};

type PackedKeyRow = {
  id: string;
  salesRecordId?: string | null;
  invoiceNumber?: string | null;
  packingCompletedAt?: Date | null;
  createdAt: Date;
};

/** Satu baris per nota, terbaru dulu: satu paket bisa punya catatan QR dan catatan packing sekaligus. */
export function onePerInvoice<T extends PackedKeyRow>(rows: T[]): T[] {
  const time = (row: T) => new Date(row.packingCompletedAt || row.createdAt).getTime();
  const seen = new Set<string>();
  return [...rows].sort((a, b) => time(b) - time(a)).filter((row) => {
    const key = row.salesRecordId || row.invoiceNumber || row.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function countPacked(range: { gte?: Date; lte?: Date }): Promise<number> {
  const rows = await prisma.cctvDetectionLog.findMany({
    where: { AND: [PACKED_CONDITION, getPackingDateCondition(range)] },
    select: { id: true, salesRecordId: true, invoiceNumber: true, packingCompletedAt: true, createdAt: true },
  });
  return onePerInvoice(rows).length;
}

export function getActivityDateCondition(range: { gte?: Date; lte?: Date }) {
  return {
    OR: [
      { packingCompletedAt: range },
      { firstSeenAt: range },
      { packingCompletedAt: null, firstSeenAt: null, createdAt: range },
    ],
  };
}

export interface ListCctvFilter {
  page?: number;
  pageSize?: number;
  search?: string;
  eventType?: string;
  cameraName?: string;
  matchStatus?: string;
  from?: string;
  to?: string;
}

export async function listCctvDetectionsPaginated(filter: ListCctvFilter) {
  const page = Math.max(1, Number(filter.page) || 1);
  const pageSize = Math.max(5, Math.min(100, Number(filter.pageSize) || 20));
  const skip = (page - 1) * pageSize;

  const where: any = {};

  if (filter.eventType === "packing_completed") {
    where.AND = [PACKED_CONDITION];
  } else if (filter.eventType && filter.eventType !== "all") {
    where.eventType = filter.eventType;
  } else {
    where.eventType = { notIn: CCTV_SYSTEM_EVENT_TYPES };
  }

  if (filter.matchStatus && filter.matchStatus !== "all") {
    where.matchStatus = filter.matchStatus;
  }

  if (filter.cameraName && filter.cameraName !== "all") {
    where.cameraName = { contains: filter.cameraName, mode: "insensitive" };
  }

  if (filter.search && filter.search.trim()) {
    const s = filter.search.trim();
    where.OR = [
      { invoiceNumber: { contains: s, mode: "insensitive" } },
      { customerName: { contains: s, mode: "insensitive" } },
      { cameraName: { contains: s, mode: "insensitive" } },
      { sourceLabel: { contains: s, mode: "insensitive" } },
      { notes: { contains: s, mode: "insensitive" } },
    ];
  }

  const dateRange = parseDateFilterRange(filter.from, filter.to);
  if (dateRange) {
    where.AND = [
      ...(where.AND || []),
      getActivityDateCondition(dateRange),
    ];
  }

  const [items, total] = await Promise.all([
    prisma.cctvDetectionLog.findMany({
      where,
      orderBy: [{ packingCompletedAt: "desc" }, { createdAt: "desc" }],
      skip,
      take: pageSize,
      include: {
        salesRecord: {
          select: {
            id: true,
            transactionNumber: true,
            customerName: true,
            total: true,
            doPackingStatus: true,
          },
        },
      },
    }),
    prisma.cctvDetectionLog.count({ where }),
  ]);

  const mappedItems = items.map((it) => ({
    ...it,
    screenshotPhotoUrl:
      sanitizeCctvEvidenceUrl(it.screenshotPhotoUrl) ||
      sanitizeCctvEvidenceUrl(it.evidenceUrl) ||
      (it.cctvLabelId ? `/api/cctv/evidence?labelId=${it.cctvLabelId}` : null),
    evidenceUrl:
      sanitizeCctvEvidenceUrl(it.evidenceUrl) ||
      sanitizeCctvEvidenceUrl(it.screenshotPhotoUrl) ||
      (it.cctvLabelId ? `/api/cctv/evidence?labelId=${it.cctvLabelId}` : null),
  }));

  return {
    items: mappedItems,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function getCctvStats() {
  const todayRange = jakartaTodayRange();
  const todayActivityCond = getActivityDateCondition(todayRange);

  const [totalToday, totalPackedToday, totalAnomaliesToday, byStoreRaw, byCameraRaw] =
    await Promise.all([
      prisma.cctvDetectionLog.count({
        where: { eventType: { notIn: CCTV_SYSTEM_EVENT_TYPES }, ...todayActivityCond },
      }),
      countPacked(todayRange),
      prisma.cctvDetectionLog.count({
        where: {
          eventType: { in: CCTV_ALERT_EVENT_TYPES },
          ...todayActivityCond,
        },
      }),
      prisma.cctvDetectionLog.groupBy({
        by: ["sourceLabel"],
        where: {
          sourceLabel: { not: null },
          ...todayActivityCond,
        },
        _count: { id: true },
      }),
      prisma.cctvDetectionLog.groupBy({
        by: ["cameraName"],
        where: {
          cameraName: { not: null },
          ...todayActivityCond,
        },
        _count: { id: true },
      }),
    ]);

  const byStore: Record<string, number> = {};
  for (const s of byStoreRaw) {
    if (s.sourceLabel) byStore[s.sourceLabel] = s._count.id;
  }

  const byCamera: Record<string, number> = {};
  for (const c of byCameraRaw) {
    if (c.cameraName) byCamera[c.cameraName] = c._count.id;
  }

  // Coba ambil data kamera live dari CCTV VPS
  const liveSystem = await getCctvSystemStatus().catch(() => null);

  return {
    today: {
      totalDetections: totalToday,
      totalPacked: totalPackedToday,
      totalAnomalies: totalAnomaliesToday,
      byStore,
      byCamera,
    },
    liveSystem,
  };
}

export async function getCctvDetectionForSales(salesRecordId: string, invoiceNumber?: string) {
  if (!salesRecordId && !invoiceNumber) return null;

  // 1. Prioritaskan pencarian pasti berbasis salesRecordId
  let log = salesRecordId
    ? await prisma.cctvDetectionLog.findFirst({
        where: { salesRecordId },
        orderBy: [{ packingCompletedAt: "desc" }, { createdAt: "desc" }],
      })
    : null;

  // 2. Fallback ke invoiceNumber HANYA jika belum ditemukan dan nomor invoice valid (panjang >= 3)
  if (!log && invoiceNumber && invoiceNumber.trim().length >= 3) {
    const cleanInv = invoiceNumber.trim();
    log = await prisma.cctvDetectionLog.findFirst({
      where: {
        OR: [
          { invoiceNumber: cleanInv },
          { slmReference: cleanInv },
        ],
        matchStatus: { in: ["matched", "review"] },
      },
      orderBy: [{ packingCompletedAt: "desc" }, { createdAt: "desc" }],
    });
  }

  if (!log) return null;

  // 3. Sanitasi URL bukti agar otomatis melewati proxy internal HTTPS bebas dari Mixed Content
  return {
    ...log,
    screenshotPhotoUrl:
      sanitizeCctvEvidenceUrl(log.screenshotPhotoUrl) ||
      sanitizeCctvEvidenceUrl(log.evidenceUrl) ||
      (log.cctvLabelId ? `/api/cctv/evidence?labelId=${log.cctvLabelId}` : null),
    evidenceUrl:
      sanitizeCctvEvidenceUrl(log.evidenceUrl) ||
      sanitizeCctvEvidenceUrl(log.screenshotPhotoUrl) ||
      (log.cctvLabelId ? `/api/cctv/evidence?labelId=${log.cctvLabelId}` : null),
  };
}

export interface CctvOutboundReportFilter {
  page?: number;
  pageSize?: number;
  from?: string;
  to?: string;
  cameraName?: string;
  sourceLabel?: string;
  search?: string;
}

export async function listCctvCameraNames(): Promise<string[]> {
  const groups = await prisma.cctvDetectionLog.groupBy({
    by: ["cameraName"],
    where: { cameraName: { not: null } },
  });
  return groups.map((g) => g.cameraName).filter((c): c is string => Boolean(c));
}

export async function getCctvOutboundReport(filter: CctvOutboundReportFilter) {
  const page = Math.max(1, Number(filter.page) || 1);
  const pageSize = Math.max(5, Math.min(100, Number(filter.pageSize) || 20));
  const skip = (page - 1) * pageSize;

  const where: any = { AND: [PACKED_CONDITION] };

  if (filter.cameraName && filter.cameraName !== "all") {
    where.cameraName = { contains: filter.cameraName, mode: "insensitive" };
  }

  if (filter.sourceLabel && filter.sourceLabel !== "all") {
    where.sourceLabel = { contains: filter.sourceLabel, mode: "insensitive" };
  }

  if (filter.search && filter.search.trim()) {
    const s = filter.search.trim();
    where.OR = [
      { invoiceNumber: { contains: s, mode: "insensitive" } },
      { customerName: { contains: s, mode: "insensitive" } },
      { notes: { contains: s, mode: "insensitive" } },
      {
        salesRecord: {
          OR: [
            { customerName: { contains: s, mode: "insensitive" } },
            { transactionNumber: { contains: s, mode: "insensitive" } },
          ],
        },
      },
    ];
  }

  const dateRange = parseDateFilterRange(filter.from, filter.to);
  if (dateRange) {
    where.AND = [
      ...(where.AND || []),
      getPackingDateCondition(dateRange),
    ];
  }

  const allDetectedLogs = onePerInvoice(await prisma.cctvDetectionLog.findMany({
    where,
    select: {
      id: true,
      salesRecordId: true,
      invoiceNumber: true,
      packingCompletedAt: true,
      createdAt: true,
      cameraName: true,
      salesRecord: { select: { items: { select: { quantity: true } } } },
    },
  }));
  const total = allDetectedLogs.length;
  const pageIds = allDetectedLogs.slice(skip, skip + pageSize).map((log) => log.id);
  const pageRows = pageIds.length === 0 ? [] : await prisma.cctvDetectionLog.findMany({
    where: { id: { in: pageIds } },
    include: {
      salesRecord: {
        select: {
          id: true,
          transactionNumber: true,
          customerName: true,
          customerLocation: true,
          shippingMethod: true,
          total: true,
          doPackingStatus: true,
          doShippingStatus: true,
          items: {
            select: {
              id: true,
              productRef: true,
              productId: true,
              manualProduct: true,
              quantity: true,
              unitSnapshot: true,
            },
          },
        },
      },
    },
  });
  const items = pageRows.sort((a, b) => pageIds.indexOf(a.id) - pageIds.indexOf(b.id));

  let totalSkusDispatched = 0;
  const cameraCounts: Record<string, number> = {};

  for (const log of allDetectedLogs) {
    if (log.cameraName) {
      cameraCounts[log.cameraName] = (cameraCounts[log.cameraName] || 0) + 1;
    }
    if (log.salesRecord?.items) {
      for (const it of log.salesRecord.items) {
        totalSkusDispatched += Number(it.quantity) || 0;
      }
    }
  }

  let topCamera = "—";
  let maxCount = 0;
  for (const [cam, count] of Object.entries(cameraCounts)) {
    if (count > maxCount) {
      maxCount = count;
      topCamera = cam;
    }
  }

  const mappedItems = items.map((it) => ({
    ...it,
    screenshotPhotoUrl:
      sanitizeCctvEvidenceUrl(it.screenshotPhotoUrl) ||
      sanitizeCctvEvidenceUrl(it.evidenceUrl) ||
      (it.cctvLabelId ? `/api/cctv/evidence?labelId=${it.cctvLabelId}` : null),
    evidenceUrl:
      sanitizeCctvEvidenceUrl(it.evidenceUrl) ||
      sanitizeCctvEvidenceUrl(it.screenshotPhotoUrl) ||
      (it.cctvLabelId ? `/api/cctv/evidence?labelId=${it.cctvLabelId}` : null),
  }));

  return {
    items: mappedItems,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    summary: {
      totalOutboundPackages: total,
      totalSkusDispatched,
      topCamera,
      cameraCounts,
    },
  };
}

export async function getCctvDashboardSummary() {
  const todayRange = jakartaTodayRange();
  const todayActivityCond = getActivityDateCondition(todayRange);

  const [totalPackedToday, totalDetectionsToday, totalAnomaliesToday, recentPacked, liveSystem, capturedToday, recentCaptured] =
    await Promise.all([
      countPacked(todayRange),
      prisma.cctvDetectionLog.count({
        where: { eventType: { notIn: CCTV_SYSTEM_EVENT_TYPES }, ...todayActivityCond },
      }),
      prisma.cctvDetectionLog.count({
        where: {
          OR: [
            { eventType: { in: CCTV_ALERT_EVENT_TYPES } },
            { matchStatus: "unmatched" },
            { matchStatus: "review" },
          ],
          NOT: { eventType: { in: CCTV_SYSTEM_EVENT_TYPES } },
          AND: [todayActivityCond],
        },
      }),
      prisma.cctvDetectionLog.findMany({
        where: {
          eventType: "packing_completed",
        },
        orderBy: [{ packingCompletedAt: "desc" }, { createdAt: "desc" }],
        take: 5,
        include: {
          salesRecord: {
            select: {
              id: true,
              transactionNumber: true,
              customerName: true,
              total: true,
            },
          },
        },
      }),
      getCctvSystemStatus().catch(() => null),
      // Label sudah tertangkap kamera hari ini tetapi belum ada event packing selesai.
      prisma.cctvDetectionLog.findMany({
        where: { eventType: "invoice_captured", matchStatus: "matched", AND: [todayActivityCond] },
        orderBy: [{ firstSeenAt: "desc" }, { createdAt: "desc" }],
        take: 200,
        include: {
          salesRecord: {
            select: { id: true, transactionNumber: true, customerName: true, total: true, doPackingStatus: true },
          },
        },
      }).catch(() => []),
      // Label terbaru yang terbaca kamera (tanpa batas hari), untuk daftar "Paket terakhir" yang selalu terkini.
      prisma.cctvDetectionLog.findMany({
        where: { eventType: "invoice_captured", matchStatus: "matched" },
        orderBy: [{ firstSeenAt: "desc" }, { createdAt: "desc" }],
        take: 20,
        include: {
          salesRecord: {
            select: { id: true, transactionNumber: true, customerName: true, total: true, doPackingStatus: true },
          },
        },
      }).catch(() => []),
    ]);

  const inProgressSeen = new Set<string>();
  const inProgress = capturedToday.filter((item) => {
    if (item.packingCompletedAt || item.salesRecord?.doPackingStatus === "sudah") return false;
    const key = item.salesRecordId || item.invoiceNumber || item.id;
    if (inProgressSeen.has(key)) return false;
    inProgressSeen.add(key);
    return true;
  });
  const serializedInProgress = inProgress.slice(0, 5).map((item) => ({
    id: item.id,
    invoiceNumber: item.invoiceNumber,
    customerName: item.customerName,
    cameraName: item.cameraName,
    screenshotPhotoUrl:
      sanitizeCctvEvidenceUrl(item.screenshotPhotoUrl) ||
      sanitizeCctvEvidenceUrl(item.evidenceUrl) ||
      (item.cctvLabelId ? `/api/cctv/evidence?labelId=${item.cctvLabelId}` : null),
    evidenceUrl: sanitizeCctvEvidenceUrl(item.evidenceUrl) || null,
    createdAt: item.firstSeenAt || item.createdAt,
    packingCompletedAt: null,
    salesRecord: item.salesRecord
      ? {
          id: item.salesRecord.id,
          transactionNumber: item.salesRecord.transactionNumber,
          customerName: item.salesRecord.customerName,
          total: item.salesRecord.total != null ? Number(item.salesRecord.total) : 0,
        }
      : null,
  }));

  const serializedRecentPacked = recentPacked.map((item) => ({
    ...item,
    screenshotPhotoUrl:
      sanitizeCctvEvidenceUrl(item.screenshotPhotoUrl) ||
      sanitizeCctvEvidenceUrl(item.evidenceUrl) ||
      (item.cctvLabelId ? `/api/cctv/evidence?labelId=${item.cctvLabelId}` : null),
    evidenceUrl:
      sanitizeCctvEvidenceUrl(item.evidenceUrl) ||
      sanitizeCctvEvidenceUrl(item.screenshotPhotoUrl) ||
      (item.cctvLabelId ? `/api/cctv/evidence?labelId=${item.cctvLabelId}` : null),
    salesRecord: item.salesRecord
      ? {
          id: item.salesRecord.id,
          transactionNumber: item.salesRecord.transactionNumber,
          customerName: item.salesRecord.customerName,
          total: item.salesRecord.total != null ? Number(item.salesRecord.total) : 0,
        }
      : null,
  }));

  // Paket terakhir: gabungan label terbaca dan packing selesai, satu baris per nota, terbaru dulu.
  type ActivityRow = { item: (typeof recentCaptured)[number] | (typeof recentPacked)[number]; at: Date; packed: boolean };
  const activityByKey = new Map<string, ActivityRow>();
  for (const item of [...recentCaptured, ...recentPacked]) {
    const at = new Date((item.eventType === "packing_completed" ? item.packingCompletedAt : item.firstSeenAt) || item.createdAt);
    const sale = item.salesRecord as { doPackingStatus?: string | null } | null;
    const packed = item.eventType === "packing_completed" || Boolean(item.packingCompletedAt) || sale?.doPackingStatus === "sudah";
    const key = item.salesRecordId || item.invoiceNumber || item.id;
    const current = activityByKey.get(key);
    if (!current || at > current.at) activityByKey.set(key, { item, at, packed: packed || Boolean(current?.packed) });
    else if (packed) current.packed = true;
  }
  const recentActivity = Array.from(activityByKey.values())
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, 6)
    .map(({ item, at, packed }) => ({
      id: item.id,
      invoiceNumber: item.invoiceNumber,
      customerName: item.customerName,
      cameraName: item.cameraName,
      screenshotPhotoUrl:
        sanitizeCctvEvidenceUrl(item.screenshotPhotoUrl) ||
        sanitizeCctvEvidenceUrl(item.evidenceUrl) ||
        (item.cctvLabelId ? `/api/cctv/evidence?labelId=${item.cctvLabelId}` : null),
      evidenceUrl: sanitizeCctvEvidenceUrl(item.evidenceUrl) || null,
      createdAt: at.toISOString(),
      packingCompletedAt: null,
      status: packed ? ("packed" as const) : ("label_read" as const),
      salesRecord: item.salesRecord
        ? {
            id: item.salesRecord.id,
            transactionNumber: item.salesRecord.transactionNumber,
            customerName: item.salesRecord.customerName,
            total: item.salesRecord.total != null ? Number(item.salesRecord.total) : 0,
          }
        : null,
    }));

  return {
    today: {
      totalPacked: totalPackedToday,
      totalDetections: totalDetectionsToday,
      totalAnomalies: totalAnomaliesToday,
      totalInProgress: inProgress.length,
    },
    recentPacked: serializedRecentPacked,
    recentInProgress: serializedInProgress,
    recentActivity,
    liveSystem,
    updatedAt: new Date().toISOString(),
  };
}

export interface CctvAnomaliesFilter {
  page?: number;
  pageSize?: number;
  from?: string;
  to?: string;
  search?: string;
  cameraName?: string;
}

export async function getCctvAnomaliesReport(filter: CctvAnomaliesFilter) {
  const page = Math.max(1, Number(filter.page) || 1);
  const pageSize = Math.max(5, Math.min(100, Number(filter.pageSize) || 20));
  const skip = (page - 1) * pageSize;

  const where: any = {
    OR: [
      { eventType: { in: CCTV_ALERT_EVENT_TYPES } },
      { matchStatus: "unmatched" },
      { matchStatus: "review" },
    ],
    NOT: { eventType: { in: CCTV_SYSTEM_EVENT_TYPES } },
  };

  if (filter.cameraName && filter.cameraName !== "all") {
    where.cameraName = { contains: filter.cameraName, mode: "insensitive" };
  }

  if (filter.search && filter.search.trim()) {
    const s = filter.search.trim();
    where.AND = [
      {
        OR: [
          { invoiceNumber: { contains: s, mode: "insensitive" } },
          { customerName: { contains: s, mode: "insensitive" } },
          { notes: { contains: s, mode: "insensitive" } },
        ],
      },
    ];
  }

  const dateRange = parseDateFilterRange(filter.from, filter.to);
  if (dateRange) {
    where.AND = [
      ...(where.AND || []),
      getActivityDateCondition(dateRange),
    ];
  }

  const [items, total] = await Promise.all([
    prisma.cctvDetectionLog.findMany({
      where,
      orderBy: [{ firstSeenAt: "desc" }, { createdAt: "desc" }],
      skip,
      take: pageSize,
    }),
    prisma.cctvDetectionLog.count({ where }),
  ]);

  const mappedItems = items.map((it) => ({
    ...it,
    screenshotPhotoUrl:
      sanitizeCctvEvidenceUrl(it.screenshotPhotoUrl) ||
      sanitizeCctvEvidenceUrl(it.evidenceUrl) ||
      (it.cctvLabelId ? `/api/cctv/evidence?labelId=${it.cctvLabelId}` : null),
    evidenceUrl:
      sanitizeCctvEvidenceUrl(it.evidenceUrl) ||
      sanitizeCctvEvidenceUrl(it.screenshotPhotoUrl) ||
      (it.cctvLabelId ? `/api/cctv/evidence?labelId=${it.cctvLabelId}` : null),
  }));

  return {
    items: mappedItems,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function getCctvCamerasReport() {
  const todayRange = jakartaTodayRange();
  const todayActivityCond = getActivityDateCondition(todayRange);

  const [allTimeGroupBy, todayGroupBy, liveSystem] = await Promise.all([
    prisma.cctvDetectionLog.groupBy({
      by: ["cameraName"],
      where: { cameraName: { not: null } },
      _count: { id: true },
      _max: { packingCompletedAt: true, createdAt: true },
    }),
    prisma.cctvDetectionLog.groupBy({
      by: ["cameraName"],
      where: {
        cameraName: { not: null },
        ...todayActivityCond,
      },
      _count: { id: true },
    }),
    getCctvSystemStatus().catch(() => null),
  ]);

  const todayCountMap: Record<string, number> = {};
  for (const t of todayGroupBy) {
    if (t.cameraName) todayCountMap[t.cameraName] = t._count.id;
  }

  const cameras = allTimeGroupBy
    .filter((g): g is typeof g & { cameraName: string } => Boolean(g.cameraName))
    .map((g) => ({
      name: g.cameraName,
      totalAllTime: g._count.id,
      totalToday: todayCountMap[g.cameraName] || 0,
      lastSeenAt: g._max.packingCompletedAt || g._max.createdAt,
      isOnline: liveSystem?.cameras?.some((c) => c.name.toLowerCase() === g.cameraName.toLowerCase() && c.status === "online") ?? false,
    }));

  return {
    cameras,
    liveSystem,
  };
}

