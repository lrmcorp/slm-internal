#!/usr/bin/env bash
# Baca saja: nota MJ yang dibatalkan 60 hari terakhir dan statusnya di SLM (nota + DO).
# Log workflow publik: hanya jumlah, tanpa nomor nota.
set -euo pipefail
CSV=$(mktemp)
trap 'rm -f "$CSV"' EXIT
MJPG=$(docker ps --format '{{.Names}}' | grep -iE '^mj' | grep -iE 'postgres|[-_]db' | head -1 || true)
[ -n "$MJPG" ] || { echo "Container database MJ tidak ditemukan:"; docker ps --format '{{.Names}}'; exit 1; }
echo "DB MJ: $MJPG"
mjq() { docker exec -i "$MJPG" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -F "," -v ON_ERROR_STOP=1' ; }
MJAPP=$(docker ps --format '{{.Names}}' | grep -iE '^mj[-_]app|^mj$' | head -1 || true)
[ -n "$MJAPP" ] && echo "MJ mengirim nota ke host: $(docker exec "$MJAPP" printenv SLM_API_BASE_URL 2>/dev/null | sed -E 's#^https?://([^/]+).*#\1#')"
SLMPG=slm-postgres
slmq() { docker exec -i "$SLMPG" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -F " | " -v ON_ERROR_STOP=1' ; }

echo "== MJ: nota batal 60 hari terakhir per status sinkron SLM"
echo "SELECT \"slmSyncStatus\", coalesce(\"slmCancellationStatus\",'-'), \"stockReleaseStatus\", count(*), count(*) FILTER (WHERE \"slmCancellationError\" IS NOT NULL) FROM \"SalesRecord\" WHERE \"approvalStatus\"='cancelled' AND \"createdAt\" > now() - interval '60 days' GROUP BY 1,2,3 ORDER BY 4 DESC;" | mjq | tr ',' ' '

echo "SELECT id, coalesce(\"transactionNumber\",''), \"slmSyncStatus\", to_char(coalesce(\"slmCancelledAt\", \"createdAt\"),'MM-DD HH24:MI') FROM \"SalesRecord\" WHERE \"approvalStatus\"='cancelled' AND \"createdAt\" > now() - interval '60 days';" | mjq > "$CSV"
echo "Jumlah nota batal di MJ: $(wc -l < "$CSV")"

for SLMPG in slm-postgres ankjy-postgres; do
echo "######## $SLMPG"
echo "== $SLMPG: status nota MJ yang sudah batal di MJ (per status)"
{
  echo "CREATE TEMP TABLE mjc(id text, tn text, sync text, upd text);"
  echo "COPY mjc FROM STDIN WITH (FORMAT csv);"
  cat "$CSV"
  echo '\.'
  echo "SELECT coalesce(s.\"approvalStatus\"::text,'(tidak ada di SLM)'), m.sync, count(*), count(d.id) FILTER (WHERE d.status <> 'selesai') FROM mjc m LEFT JOIN \"SalesRecord\" s ON s.source='MJ' AND s.\"externalReference\" IN (m.tn, m.id) LEFT JOIN \"DeliveryOrder\" d ON d.\"salesRecordId\"=s.id GROUP BY 1,2 ORDER BY 3 DESC;"
} | slmq
done
