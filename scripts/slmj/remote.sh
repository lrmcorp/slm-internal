#!/usr/bin/env bash
# Dijalankan di VPS oleh workflow "SLMJ · Data simulasi". Hanya menyentuh slmj-app dan slmj-postgres.
set -uo pipefail
cd "$(dirname "$0")"
q() { docker exec -i slmj-postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -F " | " -v ON_ERROR_STOP=1' ; }
case "${MODE:-cek}" in
cek)
  echo "== Container"; docker ps --format '{{.Names}} | {{.Status}}' | grep -E '^slmj' || true
  echo "== Jumlah baris per tabel"
  q <<'SQL'
SELECT relname, n_live_tup FROM pg_stat_user_tables WHERE n_live_tup > 0 ORDER BY relname;
SQL
  echo "== Hitung pasti tabel transaksi"
  for t in SalesRecord SalesRecordItem TempoReceivable TempoPayment DeliveryOrder JournalEntry InventoryMovement InventoryCostLayer InventoryCostConsumption PurchaseOrder PurchaseReceipt PurchaseInvoice PurchasePayment LandedCostItem InventoryProduct InventoryBalance InventoryOpname InventoryAdjustment ExpenseRecord SalesReturn Customer Supplier; do
    printf '%s: ' "$t"; echo "SELECT count(*) FROM \"$t\";" | q
  done
  echo "== User per role (aktif)"; echo 'SELECT role, "isActive", count(*) FROM "User" GROUP BY 1,2;' | q
  echo "== Tipe"; echo 'SELECT code, name, "isActive" FROM "BookkeepingType" ORDER BY code;' | q
  echo "== Lokasi"; echo 'SELECT code, name FROM "InventoryLocation";' | q
  echo "== Contoh SKU barang (20)"; echo 'SELECT sku, name, unit, "isActive" FROM "InventoryProduct" ORDER BY sku LIMIT 20;' | q
  echo "== Rentang tanggal penjualan"; echo 'SELECT min("saleDate"), max("saleDate"), "paymentMethod", count(*) FROM "SalesRecord" GROUP BY 3;' | q
  echo "== PO pembelian"; echo 'SELECT status, count(*), min("createdAt"), max("createdAt") FROM "PurchaseOrder" GROUP BY 1;' | q
  echo "== Env slmj-app (nilai saklar saja)"
  for v in DELIVERY_ORDERS_ENABLED PUSH_ENABLED INVENTORY_SOURCE APP_URL PORT; do printf '%s=' "$v"; docker exec slmj-app printenv "$v" 2>/dev/null || echo "(kosong)"; done
  printf 'AUTH_SESSION_SECRET ada: '; docker exec slmj-app sh -c '[ -n "$AUTH_SESSION_SECRET" ] && echo ya || echo tidak'
  echo "== Image slmj-app"; docker inspect -f '{{.Config.Image}} {{.Created}}' slmj-app
  printf 'Fitur PO ada di slmj: '; docker exec slmj-app sh -c 'ls -d .next/server/app/penjualan/po >/dev/null 2>&1 && echo ya || echo tidak'
  ;;
esac
