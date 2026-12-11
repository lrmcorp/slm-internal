#!/usr/bin/env python3
"""Ubah Excel "Aneka Jaya Simulasi Penjualan dan Pembelian B3 B4" jadi data impor SLMJ.

Pakai:  python3 -I scripts/slmj/convert.py <file.xlsx>
Hasil:  scripts/slmj/data/simulasi-b3b4.json.gz

- Pembelian: batch B1 dan B2 dari sheet Master Barang (qty, FOB USD, kurs dari sheet Asumsi) dan
  sheet Pembayaran (tanggal bayar pemasok, freight, PIB, clearance). B3/B4 hanya rencana nilai.
- Penjualan: satu nota per "ID order simulasi", tanggal sama persis dengan file, jam diacak
  09:00-16:00 (urutan nomor order dalam sehari dipertahankan). Satuan Lusin, harga net per lusin.
- Pembayaran: Tunai dan Uang muka = Cash; Tempo N hari = Tempo, jatuh tempo = Tanggal bayar,
  dilunasi pada Tanggal bayar bila jatuh pada atau sebelum tanggal akhir simulasi.
"""
import collections
import datetime
import gzip
import json
import random
import sys

import openpyxl

wb = openpyxl.load_workbook(sys.argv[1], data_only=True, read_only=True)


def table(name, header_row):
    rows = list(wb[name].iter_rows(min_row=header_row, values_only=True))
    head = [str(h).strip() if h is not None else "" for h in rows[0]]
    return [dict(zip(head, r)) for r in rows[1:] if r and r[0] is not None and isinstance(r[0], (datetime.datetime, str))]


def d(value):
    return value.date().isoformat()


asumsi = {r[0]: r[1] for r in wb["Asumsi"].iter_rows(min_row=4, values_only=True) if r and r[0]}
rate = float(asumsi["Kurs Rp/USD"])
end = asumsi["Tanggal pesan batch 4"].date()

master = [r for r in table("Master Barang", 4) if str(r["ID barang"]).startswith("B")]
pay = [r for r in table("Pembayaran", 4) if isinstance(r["Tanggal"], datetime.datetime)]
landed_type = {"Freight": "FREIGHT", "PIB": "CUSTOMS_DUTY", "Clearance": "HANDLING"}


def product_name(r):
    desc = str(r["Deskripsi"]).strip().title()
    code = str(r["SKU / kategori"]).strip()
    return f"{desc} {code}" if not code.lower().startswith("kategori") else f"{desc} ({r['Unit sumber']})"


batches = []
for b in ("B1", "B2"):
    rows = [r for r in master if r["Batch"] == b]
    items = []
    for r in rows:
        lusin = round(float(r["Qty sumber"]) / float(r["Unit / lusin"]), 2)
        items.append({"sku": r["ID barang"], "name": product_name(r), "lusin": lusin,
                      "usdPerLusin": round(float(r["FOB USD"]) / lusin, 4)})
    landed = [{"type": landed_type[p["Jenis arus kas"]], "label": p["Jenis arus kas"], "date": d(p["Tanggal"]),
               "amountIdr": round(float(p["Nilai Rp"]))} for p in pay if p["Batch"] == b and p["Jenis arus kas"] in landed_type]
    payments = [{"date": d(p["Tanggal"]), "amountIdr": round(float(p["Nilai Rp"]), 2), "note": p["Dasar / asumsi"] or ""}
                for p in pay if p["Batch"] == b and p["Jenis arus kas"] == "Pembelian"]
    batches.append({"batch": b, "invoice": rows[0]["Invoice"], "invoiceDate": d(rows[0]["Tgl invoice"]),
                    "receiptDate": d(rows[0]["Awal penjualan"]), "rate": rate, "items": items, "landed": landed,
                    "payments": payments, "fobUsd": round(sum(float(r["FOB USD"]) for r in rows), 2)})

plans = [{"batch": p["Batch"], "date": d(p["Tanggal"]), "amountIdr": round(float(p["Nilai Rp"]))}
         for p in pay if p["Jenis arus kas"] == "Pesanan baru"]

sales_rows = table("Transaksi", 4)
orders = collections.OrderedDict()
for r in sales_rows:
    orders.setdefault(r["ID order simulasi"], []).append(r)

rng = random.Random(20270105)
by_day = collections.defaultdict(list)
for oid, rows in orders.items():
    by_day[rows[0]["Tanggal"].date()].append(oid)
times = {}
for day, ids in by_day.items():
    minutes = sorted(rng.randint(9 * 60, 16 * 60) for _ in ids)
    for oid, m in zip(sorted(ids), minutes):
        times[oid] = f"{m // 60:02d}:{m % 60:02d}"

sales = []
for oid, rows in orders.items():
    first = rows[0]
    kind = str(first["Pembayaran"]).split()[0]
    tempo = kind == "Tempo"
    pay_date = first["Tanggal bayar"].date()
    sale = {"id": oid, "date": d(first["Tanggal"]), "time": times[oid],
            "payment": "Tempo" if tempo else "Cash", "label": first["Pembayaran"],
            "items": [{"sku": r["ID barang"], "lusin": float(r["Lusin terjual"]), "price": float(r["Harga net / lsn"]),
                       "amount": float(r["Penjualan Rp"])} for r in rows]}
    if tempo:
        sale["dueDate"] = pay_date.isoformat()
        sale["paidOn"] = pay_date.isoformat() if pay_date <= end else None
    sales.append(sale)
sales.sort(key=lambda s: (s["date"], s["time"], s["id"]))

out = {"end": end.isoformat(), "rate": rate, "batches": batches, "plans": plans, "sales": sales}
path = "scripts/slmj/data/simulasi-b3b4.json.gz"
with gzip.open(path, "wt") as f:
    json.dump(out, f, separators=(",", ":"))
total = sum(i["amount"] for s in sales for i in s["items"])
print(f"{len(sales)} nota ({sales[0]['date']} s/d {sales[-1]['date']}), omzet Rp{total:,.0f}; "
      f"Tempo {sum(s['payment'] == 'Tempo' for s in sales)}, belum lunas per {end}: "
      f"{sum(s['payment'] == 'Tempo' and not s['paidOn'] for s in sales)}; "
      f"barang {sum(len(b['items']) for b in batches)}; pembelian " +
      ", ".join(f"{b['batch']} USD {b['fobUsd']:,.2f}" for b in batches))
