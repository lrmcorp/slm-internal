#!/usr/bin/env bash
# Mengatur kanal DVR yang dibaca AI (CCTV_CHANNELS), lalu mengukur beban. Kembali sendiri ke setelan lama kalau
# container bermasalah, scan QR tidak menerima video, atau RAM server hampir habis. Dipanggil "CCTV · Setel env".
set -uo pipefail
cd /opt/slm/cctv || exit 1
exec 9>/var/lock/slm-deploy.lock
flock -w 600 9 || { echo "Pemasangan lain masih berjalan"; exit 1; }
[ -f .env ] || { echo "cctv/.env belum ada"; exit 1; }
wanted='@@CHANNELS@@'
backup=".env.bak-$(date +%Y%m%d-%H%M%S)"; cp -p .env "$backup" && chmod 600 "$backup"
bridge=$(sed -nE 's#^(export )?CCTV_(CAMERA|RTSP)_[0-9]+(_URL)?=.*@([0-9.]+):.*#\4#p' .env | head -1)
store_pc() { [ -z "$bridge" ] && echo "tidak diketahui" || { ping -c 5 -i 0.3 -W 2 -q "$bridge" >/dev/null 2>&1 && echo terjangkau || echo "TIDAK terjangkau"; }; }
apply() { docker compose up -d >/dev/null 2>&1 || echo "docker compose up gagal"; }
restore() { cat "$backup" > .env; apply; echo "DIKEMBALIKAN ke setelan sebelumnya: $1"; exit 1; }
grep -vE '^(export )?CCTV_CHANNELS=' .env > .env.next || true
printf 'CCTV_CHANNELS=%s\n' "$wanted" >> .env.next; cat .env.next > .env; rm -f .env.next
cpu() { docker exec "cctvslm-$1-1" cat /sys/fs/cgroup/cpu.stat 2>/dev/null | awk '/^usage_usec/{print $2}'; }
# Alamat di jawaban relay memuat kata sandi DVR: hanya nama kanal dan jumlah byte yang keluar dari python.
streams() { docker exec cctvslm-go2rtc-1 wget -qO- http://127.0.0.1:1984/api/streams 2>/dev/null; }
cat > /tmp/cctv-kanal.py <<'PY'
import json, re, sys
def load(p):
    out = {}
    for name, s in (json.load(open(p)) or {}).items():
        m = re.fullmatch(r"ch(\d{1,2})(01|02)", name)
        if m:
            out[int(m[1]), m[2]] = sum(int(x.get("bytes_recv") or x.get("recv") or 0) for x in (s.get("producers") or []) if isinstance(x, dict))
    return out
a, b, sec = load(sys.argv[1]), load(sys.argv[2]), float(sys.argv[3])
rate = {k: max(0, b[k] - a.get(k, 0)) * 8 / sec / 1000 for k in b}
nums = sorted({n for n, _ in b})
print("kanal mengirim gambar:", ",".join(str(n) for n in nums if any(rate.get((n, s), 0) > 1 for s in ("01", "02"))) or "-")
print("kanal tanpa gambar:", ",".join(str(n) for n in nums if not any(rate.get((n, s), 0) > 1 for s in ("01", "02"))) or "-")
print("stream utama terbuka:", ",".join(str(n) for n in nums if rate.get((n, "01"), 0) > 1) or "-")
print("internet toko terpakai: %.1f Mbps (stream kecil %.1f, utama %.1f)" % tuple(sum(v for k, v in rate.items() if k[1] in s) / 1000 for s in (("01", "02"), ("02",), ("01",))))
PY
measure() {
  streams > /tmp/cctv-a.json; t0=$(date +%s.%N)
  for c in people go2rtc vision; do eval "c_$c=$(cpu $c)"; done; read -r _ u n s i w _ < /proc/stat; b0=$((u+n+s)); a0=$((b0+i+w))
  sleep "$1"
  streams > /tmp/cctv-b.json; t1=$(date +%s.%N); sec=$(awk "BEGIN{print $t1-$t0}")
  for c in people go2rtc vision; do now=$(cpu $c); eval "was=\$c_$c"; echo "CPU $c: $(awk "BEGIN{printf \"%.1f\", (${now:-0}-${was:-0})/$sec/10000}")% satu inti"; done
  read -r _ u n s i w _ < /proc/stat; b1=$((u+n+s)); a1=$((b1+i+w)); echo "CPU server seluruhnya: $(( (b1-b0)*100/(a1-a0) ))% dari $(nproc) inti"
  python3 /tmp/cctv-kanal.py /tmp/cctv-a.json /tmp/cctv-b.json "$sec" || echo "relay belum menjawab"
  docker stats --no-stream --format '{{.Name}} RAM {{.MemUsage}}' cctvslm-people-1 cctvslm-go2rtc-1 cctvslm-vision-1
  awk '/MemAvailable/{printf "RAM server tersisa: %d MB\n", $2/1024}' /proc/meminfo
}
echo "== Sebelum"; echo "PC toko: $(store_pc)"; measure 30
[ "$(store_pc)" != "TIDAK terjangkau" ] || { rm -f /tmp/cctv-a.json /tmp/cctv-b.json /tmp/cctv-kanal.py; restore "PC toko tidak terjangkau sebelum kanal ditambah"; }
since=$(date -u +%Y-%m-%dT%H:%M:%SZ); apply
echo "== Dinyalakan: CCTV_CHANNELS=$wanted"; sleep 100
echo "== Sesudah, 1"; measure 45
echo "== Sesudah, 2"; sleep 45; measure 45
echo "== Pemeriksaan"
echo "PC toko: $(store_pc)"
bad=""
for c in web worker go2rtc vision people proxy; do
  read -r st rs oom <<< "$(docker inspect -f '{{.State.Status}} {{.RestartCount}} {{.State.OOMKilled}}' cctvslm-$c-1)"
  echo "$c: $st, restart $rs, kehabisan RAM: $oom"; [ "$st" = running ] && [ "$rs" = 0 ] && [ "$oom" = false ] || bad+=" $c"
done
qr=$(python3 - <<'PY'
import json
d = json.load(open("/tmp/cctv-b.json")); a = json.load(open("/tmp/cctv-a.json"))
n = lambda s: sum(int(x.get("bytes_recv") or x.get("recv") or 0) for x in (s.get("producers") or []) if isinstance(x, dict))
print("ya" if n(d.get("ch1401", {})) > n(a.get("ch1401", {})) else "tidak")
PY
)
echo "kamera scan QR (14) menerima video: $qr"
echo "gagal sambung di pembaca QR sejak dinyalakan: $(docker logs --since "$since" cctvslm-vision-1 2>&1 | grep -c 'belum dapat diakses')"
docker logs --since "$since" cctvslm-people-1 2>&1 | grep -E "WARNING|ERROR|Traceback" | grep -viE "rtsp://|token|password" | sed -E 's/^[0-9-]+ [0-9:,]+ //' | cut -c1-140 | sort | uniq -c | sort -rn | head -5
curl -s -o /dev/null -m 10 -w 'web CCTV: HTTP %{http_code}\n' "http://127.0.0.1:$(grep -E '^CCTV_WEB_PORT=' .env | tail -1 | cut -d= -f2 | grep . || echo 8095)/login"
left=$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo)
rm -f /tmp/cctv-a.json /tmp/cctv-b.json /tmp/cctv-kanal.py
[ -z "$bad" ] || restore "container bermasalah:$bad"
[ "$qr" = ya ] || restore "kamera scan QR tidak menerima video"
[ "$left" -ge 300 ] || restore "RAM server tersisa $left MB"
echo "AKTIF: CCTV_CHANNELS=$wanted"
