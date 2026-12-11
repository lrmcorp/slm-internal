#!/usr/bin/env bash
# Dijalankan di VPS oleh workflow "SLMJ · Data simulasi". Hanya menyentuh slmj-app dan slmj-postgres;
# container tidak pernah dijalankan ulang. Log masuk repo publik: tanpa password, token, nama, atau email.
#   MODE=cek        hanya membaca + uji coba reset di dalam transaksi yang dibatalkan (ROLLBACK)
#   MODE=jalankan   cadangkan database, kosongkan transaksi, lalu impor di latar belakang
#   MODE=status     lihat kemajuan impor
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK=/root/slmj-sim-run
LOG=$WORK/import.log
q() { docker exec -i slmj-postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -F "|" -v ON_ERROR_STOP=1 -q'; }
owner() { echo 'SELECT "externalId" FROM "User" WHERE role = '"'OWNER'"' AND "isActive" ORDER BY "createdAt" LIMIT 1;' | q; }
in_app() { docker exec -e SIM_OWNER="$(owner)" slmj-app node /tmp/slmj-sim/import.mjs "$@" /tmp/slmj-sim/data.json.gz /tmp/slmj-sim/tempo-map.txt; }
copy_in() {
  docker exec slmj-app sh -c 'mkdir -p /tmp/slmj-sim'
  docker cp "$HERE/import.mjs" slmj-app:/tmp/slmj-sim/import.mjs >/dev/null
  docker cp "$HERE/data/simulasi-b3b4.json.gz" slmj-app:/tmp/slmj-sim/data.json.gz >/dev/null
}
counts() {
  q <<'SQL'
SELECT 'Penjualan', count(*), coalesce(min("saleDate")::date::text, '-'), coalesce(max("saleDate")::date::text, '-') FROM "SalesRecord";
SELECT 'Tempo ' || status, count(*), sum("remainingAmount")::bigint, '' FROM "TempoReceivable" GROUP BY status;
SELECT 'PO pembelian ' || status, count(*), '', '' FROM "PurchaseOrder" GROUP BY status;
SELECT 'Invoice pembelian ' || status, count(*), '', '' FROM "PurchaseInvoice" GROUP BY status;
SELECT 'Barang aktif', count(*), '', '' FROM "InventoryProduct" WHERE "isActive";
SELECT 'Jurnal', count(*), '', '' FROM "JournalEntry";
SQL
}
RESET_SQL='
DELETE FROM "TempoPaymentReversal"; DELETE FROM "TempoPayment"; DELETE FROM "TempoReceivable";
DELETE FROM "DeliveryOrderAssignee"; DELETE FROM "DeliveryOrderItem"; DELETE FROM "DeliveryOrder";
DELETE FROM "SalesReturnItem"; DELETE FROM "SalesReturn"; DELETE FROM "CctvDetectionLog"; DELETE FROM "StockAlertLog";
DELETE FROM "InventoryCostConsumption"; DELETE FROM "InventoryCostLayer"; DELETE FROM "InventoryMovement"; DELETE FROM "InventoryBalance";
DELETE FROM "InventoryOpnameItem"; DELETE FROM "InventoryOpname"; DELETE FROM "InventoryAdjustmentItem"; DELETE FROM "InventoryAdjustment";
DELETE FROM "InventoryTransferItem"; DELETE FROM "InventoryTransfer"; DELETE FROM "WarehouseRequestItem"; DELETE FROM "WarehouseRequest";
DELETE FROM "SalesRecordItem"; DELETE FROM "SalesRecord";
DELETE FROM "PurchasePayment"; DELETE FROM "LandedCostItem"; DELETE FROM "PurchaseInvoice";
DELETE FROM "PurchaseReceiptItem"; DELETE FROM "PurchaseReceipt"; DELETE FROM "PurchaseOrderItem"; DELETE FROM "PurchaseOrder";
DELETE FROM "JournalLine"; DELETE FROM "JournalEntry"; DELETE FROM "DailyTransactionCounter";
UPDATE "InventoryProduct" SET "isActive" = false WHERE "isActive";
'

case "${1:-${MODE:-cek}}" in
cek)
  echo "== Sebelum"; counts
  printf 'Super Admin aktif: '; [ -n "$(owner)" ] && echo ada || echo TIDAK ADA
  echo "== Tipe dan rekening"; echo 'SELECT r.id, r.name, r.currency, t.code FROM "RekeningAccount" r LEFT JOIN "RekeningAccountBookkeepingType" l ON l."rekeningAccountId" = r.id LEFT JOIN "BookkeepingType" t ON t.id = l."bookkeepingTypeId";' | q
  echo "== Uji reset di dalam transaksi (dibatalkan, tidak ada yang berubah)"
  printf 'BEGIN;\n%s\nSELECT %s, count(*) FROM "SalesRecord";\nROLLBACK;\n' "$RESET_SQL" "'sisa penjualan setelah reset (uji)'" | q && echo "Uji reset lolos"
  echo "== Ruang disk VPS"; df -h / | tail -1
  copy_in
  echo "== Uji akses API sebagai Super Admin (hanya baca)"; in_app cek 2>&1 | tail -5
  echo "== Setelah (harus sama dengan Sebelum)"; counts
  ;;
jalankan)
  if pgrep -f "remote.sh _latar" >/dev/null; then echo "Impor masih berjalan."; exit 0; fi
  mkdir -p "$WORK" /root/backups
  stamp=$(date +%Y%m%d-%H%M%S)
  dump=/root/backups/slmj-sebelum-simulasi-b3b4-$stamp.dump
  docker exec slmj-postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$dump" || { echo "Cadangan gagal, tidak ada yang diubah."; exit 1; }
  [ -s "$dump" ] || { echo "Cadangan kosong, tidak ada yang diubah."; exit 1; }
  echo "Cadangan database: $dump ($(du -h "$dump" | cut -f1))"
  echo "== Kosongkan penjualan, pembelian, stok, dan jurnal SLMJ"
  printf 'BEGIN;\n%s\nCOMMIT;\n' "$RESET_SQL" | q || { echo "Reset gagal, dibatalkan."; exit 1; }
  counts
  rm -rf "$WORK/bin" && cp -r "$HERE" "$WORK/bin"
  setsid nohup bash "$WORK/bin/remote.sh" _latar > "$LOG" 2>&1 < /dev/null &
  echo "Impor berjalan di latar belakang (log $LOG)."
  sleep 60; tail -5 "$LOG"
  ;;
lanjutkan)
  # Lanjutkan impor yang terhenti tanpa cadangan/reset; pembelian dilewati karena sudah ada.
  if pgrep -f "remote.sh _latar" >/dev/null; then echo "Impor masih berjalan."; exit 0; fi
  echo "== Kenapa berhenti: status container slmj-app"; docker inspect -f 'StartedAt={{.State.StartedAt}} Restarts={{.RestartCount}} OOMKilled={{.State.OOMKilled}}' slmj-app
  echo "== Akhir log sebelumnya"; tail -5 "$LOG" 2>/dev/null; dmesg 2>/dev/null | grep -i -E "killed process|out of memory" | tail -3 || true
  cp "$LOG" "$LOG.1" 2>/dev/null || true
  rm -rf "$WORK/bin" && cp -r "$HERE" "$WORK/bin"
  SKIP_BELI=1 setsid nohup bash "$WORK/bin/remote.sh" _latar > "$LOG" 2>&1 < /dev/null &
  echo "Impor dilanjutkan di latar belakang (log $LOG)."
  sleep 90; tail -5 "$LOG"
  ;;
_latar)
  copy_in
  set -e
  if [ "${SKIP_BELI:-}" = 1 ]; then echo "== Pembelian dilewati (sudah ada)"; else echo "== $(date '+%F %T') Pembelian"; in_app beli; fi
  echo "== $(date '+%F %T') Penjualan"; in_app jual
  echo "== $(date '+%F %T') Pelunasan Tempo"
  echo "SELECT substring(s.notes from 'SIM-[0-9]+-[0-9]+'), t.id, t.\"remainingAmount\" FROM \"TempoReceivable\" t JOIN \"SalesRecord\" s ON s.id = t.\"salesId\" WHERE s.notes LIKE 'Impor simulasi SIM-%';" | q > "$WORK/tempo-map.txt"
  docker cp "$WORK/tempo-map.txt" slmj-app:/tmp/slmj-sim/tempo-map.txt >/dev/null
  in_app bayar
  echo "== $(date '+%F %T') SELESAI"; counts
  ;;
status)
  if pgrep -f "remote.sh _latar" >/dev/null; then echo "Status: masih berjalan"; else echo "Status: tidak berjalan"; fi
  tail -25 "$LOG" 2>/dev/null || echo "Belum ada log."
  echo "== Isi SLMJ sekarang"; counts
  ;;
esac
