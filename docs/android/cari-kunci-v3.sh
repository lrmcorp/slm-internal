#!/usr/bin/env bash
# Wajib bash (bukan sh).
if [ -z "${BASH_VERSION:-}" ]; then exec bash "$0" "$@"; fi
# Cari kunci rilis Android SLM v3 di mesin ini, cocokkan sidik jarinya, lalu pasang di /root/android-keystore/slm/.
# Aman dijalankan ulang. Kata sandi dan isi kunci tidak pernah dicetak.
# Pakai:  curl -fsSL https://raw.githubusercontent.com/lrmcorp/slm-internal/main/docs/android/cari-kunci-v3.sh | sudo bash
# Opsi:   TARGET=<sha256> (bawaan: sidik jari SLM v3)   DEST=/root/android-keystore/slm   SEARCH_ROOTS="/ /mnt/flashdisk"
set -uo pipefail

TARGET="${TARGET:-e7a7a8bff6a005acdb77eb817f655bf267edf25397ffaa4c98f42a910e606b8a}"
DEST="${DEST:-/root/android-keystore/slm}"
SEARCH_ROOTS="${SEARCH_ROOTS:-/}"
work="$(mktemp -d)"; chmod 700 "$work"
trap 'rm -rf "$work"' EXIT
norm() { tr -d ':[:space:]' | tr 'A-F' 'a-f'; }

# keytool: pakai yang terpasang; kalau tidak ada, lewat Docker.
if command -v keytool >/dev/null 2>&1; then
  KT() { keytool "$@"; }
elif command -v docker >/dev/null 2>&1; then
  echo "keytool tidak ada, memakai Docker (eclipse-temurin:17-jre)..."
  docker pull -q eclipse-temurin:17-jre >/dev/null
  KT() { docker run --rm -e KSPASS -e KEYPASS -v /:/host:ro eclipse-temurin:17-jre keytool "$@" </dev/null; }
  HOSTPREFIX=/host
else
  echo "Butuh Java (keytool) atau Docker. Pasang salah satu: apt-get install -y openjdk-17-jre-headless"; exit 1
fi
HOSTPREFIX="${HOSTPREFIX:-}"

echo "== Mencari file kunci di: $SEARCH_ROOTS"
find $SEARCH_ROOTS -xdev \( -path /proc -o -path /sys -o -path /dev -o -path /run -o -path "$work" \) -prune -o \
  -type f \( -iname '*.jks' -o -iname '*.keystore' -o -iname '*.p12' -o -iname '*.pfx' -o -iname '*.bks' \) -size -64k -print 2>/dev/null > "$work/keys"
# Isi image/volume Docker juga dicek (build lama sering menyimpan kunci di dalam container).
[ -d /var/lib/docker ] && find /var/lib/docker -type f \( -iname '*.jks' -o -iname '*.keystore' -o -iname '*.p12' \) -size -64k -print 2>/dev/null >> "$work/keys"
sort -u "$work/keys" -o "$work/keys"
echo "Ditemukan $(wc -l < "$work/keys") file kunci."

# Kandidat kata sandi dari keystore.properties / gradle.properties / local.properties (tidak dicetak).
find $SEARCH_ROOTS -xdev \( -path /proc -o -path /sys -o -path /dev -o -path /run \) -prune -o \
  -type f \( -name 'keystore.properties' -o -name 'key.properties' -o -name 'signing.properties' -o -name 'gradle.properties' -o -name 'local.properties' \) -size -64k -print 2>/dev/null > "$work/props"
[ -d /var/lib/docker ] && find /var/lib/docker -type f \( -name 'keystore.properties' -o -name 'key.properties' \) -size -64k -print 2>/dev/null >> "$work/props"
: > "$work/pw"
while IFS= read -r f; do
  grep -hiE '^[[:space:]]*[A-Za-z_.]*(store|key)?_?pass(word)?[[:space:]]*[=:]' "$f" 2>/dev/null | sed -E 's/^[^=:]*[=:][[:space:]]*//; s/[[:space:]]+$//; s/^["'\'']//; s/["'\'']$//' >> "$work/pw"
done < "$work/props"
printf '%s\n' "android" "" >> "$work/pw"
[ -n "${EXTRA_PASSWORDS_FILE:-}" ] && cat "$EXTRA_PASSWORDS_FILE" >> "$work/pw"
sort -u "$work/pw" -o "$work/pw"
echo "Kandidat kata sandi: $(wc -l < "$work/pw") (tidak ditampilkan)."

found=""
while IFS= read -r ks; do
  while IFS= read -r pw; do
    out="$(KSPASS="$pw" KT -list -v -keystore "$HOSTPREFIX$ks" -storepass:env KSPASS 2>/dev/null)" || continue
    alias="$(printf '%s\n' "$out" | grep -m1 -E '^(Alias name|Nama alias):' | sed 's/^[^:]*:[[:space:]]*//')"
    sha="$(printf '%s\n' "$out" | grep -m1 'SHA256:' | sed 's/.*SHA256:[[:space:]]*//' | norm)"
    echo "  $ks -> ${sha:0:8}…${sha: -6} (alias: ${alias:-?})"
    if [ "$sha" = "$TARGET" ]; then found="$ks"; store_pw="$pw"; key_alias="$alias"; break 2; fi
    break
  done < "$work/pw"
done < "$work/keys"

if [ -z "$found" ]; then
  echo
  echo "Kunci v3 (${TARGET:0:8}…${TARGET: -6}) TIDAK ditemukan di mesin ini."
  echo "Jalankan juga di komputer/laptop lain, atau tambah lokasi: SEARCH_ROOTS=\"/ /media /mnt\"."
  echo "Kalau Anda tahu kata sandinya, tulis satu per baris di file lalu: EXTRA_PASSWORDS_FILE=/root/pw.txt"
  exit 2
fi

# Cari kata sandi kunci (sering sama dengan kata sandi store).
key_pw=""
while IFS= read -r pw; do
  if KSPASS="$store_pw" KEYPASS="$pw" KT -certreq -alias "$key_alias" -keystore "$HOSTPREFIX$found" -storepass:env KSPASS -keypass:env KEYPASS >/dev/null 2>&1; then key_pw="$pw"; break; fi
done < <(printf '%s\n' "$store_pw"; cat "$work/pw")
[ -n "$key_pw" ] || [ "$key_pw" = "$store_pw" ] || { echo "Kunci cocok, tapi kata sandi alias '$key_alias' tidak ditemukan. Tambahkan lewat EXTRA_PASSWORDS_FILE."; exit 3; }

echo
echo "== Kunci v3 ditemukan: $found"
if [ -d "$DEST" ] && [ -n "$(ls -A "$DEST" 2>/dev/null)" ]; then
  backup="${DEST}.backup-$(date +%Y%m%d-%H%M%S)"; cp -a "$DEST" "$backup"; echo "Isi lama $DEST dicadangkan ke $backup"
fi
install -d -m 700 "$DEST"
cp "$found" "$DEST/slm-release.jks"
umask 077
{
  echo "storeFile=slm-release.jks"
  echo "storePassword=$store_pw"
  echo "keyAlias=$key_alias"
  echo "keyPassword=$key_pw"
} > "$DEST/keystore.properties"
chmod 600 "$DEST/slm-release.jks" "$DEST/keystore.properties"
check="$(KSPASS="$store_pw" KT -list -v -keystore "$HOSTPREFIX$DEST/slm-release.jks" -storepass:env KSPASS 2>/dev/null | grep -m1 'SHA256:' | sed 's/.*SHA256:[[:space:]]*//' | norm)"
[ "$check" = "$TARGET" ] && echo "Terpasang di $DEST dan sidik jarinya cocok. APK SLM 2.5 sekarang bisa dibangun." || { echo "Salinan di $DEST tidak cocok, periksa manual."; exit 4; }
echo "Simpan juga satu cadangan offline (mis. flashdisk terenkripsi)."
