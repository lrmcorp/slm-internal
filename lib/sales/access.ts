import "server-only";
import { can } from "@/lib/auth/roles";
import type { CurrentUser } from "@/lib/auth/session";
import type { Sale } from "@/lib/types/sales";
import { jakartaDateKey } from "@/lib/date/jakarta";
import { saleDayKey } from "./dayKey";
import {
  getSalesRecord,
  listSalesRecordsPage,
  type PaginatedSalesRecords,
  type SalesRecordFilters,
  type SalesRecordScope,
} from "./store";

type SalesListInput = {
  page?: number;
  pageSize?: number;
  filters?: SalesRecordFilters;
};

export function salesRecordScopeForUser(user: CurrentUser): SalesRecordScope | undefined {
  if (user.role === "OWNER") return undefined;
  return user.role === "ADMIN"
    ? { createdByUserId: user.id, includeSources: ["MJ"] }
    : undefined;
}

/** Admin (sales) hanya melihat penjualan hari ini di Riwayat Penjualan; lewat hari, tidak tampil lagi. */
export function salesHistoryTodayOnly(user: Pick<CurrentUser, "role">): boolean {
  return user.role === "ADMIN";
}

/** Filter Riwayat Penjualan untuk user ini: bagi Admin, tanggal selalu dikunci ke hari ini (WIB). */
export function salesHistoryFiltersForUser(user: Pick<CurrentUser, "role">, filters: SalesRecordFilters, now = new Date()): SalesRecordFilters {
  if (!salesHistoryTodayOnly(user)) return filters;
  const today = jakartaDateKey(now);
  return { ...filters, from: today, to: today };
}

/** Halaman detail/ubah penjualan: Admin hanya boleh membuka nota hari ini (halaman cetak tidak dibatasi di sini). */
export function isSaleInHistoryWindow(user: Pick<CurrentUser, "role">, sale: Pick<Sale, "transactionAt" | "saleDate">, now = new Date()): boolean {
  return !salesHistoryTodayOnly(user) || saleDayKey(sale) === jakartaDateKey(now);
}

export function canViewSalesRecord(user: CurrentUser, sale: Sale): boolean {
  if (!can(user, "penjualan.create") && !can(user, "reports.view") && !can(user, "penjualan.manage")) return false;
  if (sale.source === "MJ") return true;
  return true;
}

export async function listSalesRecordsPageForUser(
  user: CurrentUser,
  input: SalesListInput = {},
): Promise<PaginatedSalesRecords> {
  return listSalesRecordsPage({ ...input, scope: salesRecordScopeForUser(user) });
}

export async function getSalesRecordForUser(id: string, user: CurrentUser): Promise<Sale | undefined> {
  const sale = await getSalesRecord(id);
  return sale && canViewSalesRecord(user, sale) ? sale : undefined;
}
