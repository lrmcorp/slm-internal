#!/usr/bin/env python3
"""Uji login RTSP ke kanal 1-16 langsung ke DVR, tanpa relay. Hanya membaca (DESCRIBE), tidak membuka video.

Dijalankan di server CCTV oleh workflow "CCTV · Setel env" dengan isian "periksa". Log-nya publik: alamat, nama akun,
dan kata sandi tidak dicetak; akun yang berbeda disebut A, B, dan seterusnya.
"""
import hashlib
import re
import secrets
import socket
import sys
import time
from urllib.parse import unquote, urlsplit

LINE = re.compile(r"^(?:export\s+)?CCTV_(?:CAMERA_(\d+)(_SPEAKER)?_URL|RTSP_(\d+))=(.+)$")
PATH = re.compile(r"(/Streaming/Channels/)\d+(0[1-9])")


def md5(text):
    return hashlib.md5(text.encode()).hexdigest()


def read_env(path):
    video, speaker = {}, {}
    for line in open(path, encoding="utf-8"):
        match = LINE.match(line.strip())
        if match:
            url = urlsplit(match[4].strip().strip("'\""))
            if url.username:
                (speaker if match[2] else video)[int(match[1] or match[3])] = url
    return video, speaker


def ask(conn, uri, auth=None, seq=1):
    request = f"DESCRIBE {uri} RTSP/1.0\r\nCSeq: {seq}\r\nAccept: application/sdp\r\n"
    if auth:
        request += f"Authorization: {auth}\r\n"
    conn.sendall((request + "\r\n").encode())
    data = b""
    while b"\r\n\r\n" not in data and len(data) < 65536:
        part = conn.recv(4096)
        if not part:
            break
        data += part
    return data.decode("utf-8", "replace")


def code(reply):
    match = re.match(r"RTSP/1\.\d (\d{3})", reply)
    return match[1] if match else "tanpa jawaban"


def login(url, channel):
    """Kode RTSP setelah login: 200 diterima, 401 ditolak, 404 kanal tidak ada."""
    uri = f"rtsp://{url.hostname}:{url.port or 554}" + PATH.sub(rf"\g<1>{channel}\g<2>", url.path)
    user, password = unquote(url.username), unquote(url.password or "")
    conn = None
    try:
        # Nonce dari DVR hanya berlaku di sambungan yang sama.
        conn = socket.create_connection((url.hostname, url.port or 554), timeout=8)
        first = ask(conn, uri)
        challenge = re.search(r"(?im)^WWW-Authenticate:\s*Digest (.+)$", first)
        if code(first) != "401" or not challenge:
            return code(first)
        fields = dict(re.findall(r'(\w+)="([^"]*)"', challenge[1]))
        realm, nonce = fields.get("realm", ""), fields.get("nonce", "")
        ha1, ha2 = md5(f"{user}:{realm}:{password}"), md5(f"DESCRIBE:{uri}")
        auth = f'Digest username="{user}", realm="{realm}", nonce="{nonce}", uri="{uri}"'
        if "qop" in fields:
            cnonce = secrets.token_hex(8)
            auth += f', qop=auth, nc=00000001, cnonce="{cnonce}", response="{md5(f"{ha1}:{nonce}:00000001:{cnonce}:auth:{ha2}")}"'
        else:
            auth += f', response="{md5(f"{ha1}:{nonce}:{ha2}")}"'
        return code(ask(conn, uri, auth, 2))
    except OSError as error:
        return type(error).__name__
    finally:
        if conn:
            conn.close()


def main():
    video, speaker = read_env(sys.argv[1] if len(sys.argv) > 1 else "/opt/slm/cctv/.env")
    video = {n: u for n, u in video.items() if u.scheme == "rtsp" and PATH.search(u.path)}
    if not video:
        sys.exit("Belum ada alamat kamera di .env")
    accounts = {}
    name = lambda u: accounts.setdefault((unquote(u.username), unquote(u.password or "")), (chr(65 + len(accounts)), u))[0]
    for n in sorted(video):
        print(f"kamera {n}: akun {name(video[n])}")
    streams = dict(accounts)
    for n in sorted(speaker):
        print(f"speaker {n}: akun {name(speaker[n])}")
    print("akun kamera semuanya sama" if len(streams) == 1 else f"ada {len(streams)} akun kamera yang berbeda")
    meaning = {"200": "diterima", "401": "login DITOLAK", "403": "tidak diizinkan", "404": "kanal tidak ada"}
    for label, url in streams.values():
        working = [n for n in sorted(video) if name(video[n]) == label]
        # DVR bisa mengunci alamat server setelah beberapa login gagal, jadi kanal yang sudah jalan diuji dulu dan
        # percobaan berhenti setelah 4 penolakan.
        answer = login(url, working[0])
        print(f"akun {label} ke kanal {working[0]} (sudah jalan): {answer} {meaning.get(answer, '')}".rstrip())
        if answer != "200":
            print("Kanal yang sudah jalan pun gagal, jadi kanal lain tidak dicoba.")
            continue
        refused = 0
        for channel in (n for n in range(1, 17) if n not in working):
            time.sleep(1)
            answer = login(url, channel)
            print(f"akun {label} ke kanal {channel}: {answer} {meaning.get(answer, '')}".rstrip())
            refused += answer in ("401", "403")
            if refused >= 4:
                print("Berhenti setelah 4 penolakan; sisanya tidak dicoba.")
                break
        time.sleep(1)
        print(f"akun {label} ke kanal {working[0]} setelah percobaan: {login(url, working[0])}")


if __name__ == "__main__":
    main()
