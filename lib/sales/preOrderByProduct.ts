import type { PreOrderRow } from "@/lib/sales/preOrderList";

export type ProductKoliInfo = { unit: string; unitsPerKoli: number | null };

export type PreOrderProductGroup = {
  code: string;
  name: string | null;
  unit: string | null;
  quantity: number;
  /** Total karton (koli). null = isi per koli belum diatur di Master Barang atau satuannya beda. */
  koli: number | null;
  nominal: number;
  customers: { name: string; quantity: number; source?: "MJ" }[];
  poCount: number;
};

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

/** Rekap PO per kode barang: siapa yang pesan, total nominal, dan total karton. Urut nominal terbesar. */
export function groupPreOrdersByProduct(rows: PreOrderRow[], koliBySku: Map<string, ProductKoliInfo>): PreOrderProductGroup[] {
  const groups = new Map<string, PreOrderProductGroup & { koliKnown: boolean; poIds: Set<string> }>();
  for (const row of rows) {
    for (const item of row.summary?.items ?? []) {
      const key = item.code.trim().toUpperCase();
      let group = groups.get(key);
      if (!group) {
        group = { code: item.code, name: item.name, unit: item.unit, quantity: 0, koli: 0, nominal: 0, customers: [], poCount: 0, koliKnown: true, poIds: new Set() };
        groups.set(key, group);
      }
      group.name ||= item.name;
      group.quantity += item.quantity;
      group.nominal += item.subtotal;
      group.poIds.add(row.id);
      const info = koliBySku.get(key);
      if (info?.unitsPerKoli && info.unitsPerKoli > 0 && (!item.unit || same(item.unit, info.unit))) {
        group.koli = (group.koli ?? 0) + item.quantity / info.unitsPerKoli;
      } else {
        group.koliKnown = false;
      }
      const customer = group.customers.find((c) => c.name === row.customerName && c.source === row.source);
      if (customer) customer.quantity += item.quantity;
      else group.customers.push({ name: row.customerName, quantity: item.quantity, ...(row.source ? { source: row.source } : {}) });
    }
  }
  return Array.from(groups.values())
    .map(({ koliKnown, poIds, ...group }) => ({
      ...group,
      koli: koliKnown ? Math.round((group.koli ?? 0) * 10) / 10 : null,
      poCount: poIds.size,
      customers: group.customers.sort((a, b) => b.quantity - a.quantity)
    }))
    .sort((a, b) => b.nominal - a.nominal);
}
