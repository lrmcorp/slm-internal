#!/usr/bin/env node
/**
 * Impor simulasi Aneka Jaya (pembelian B1/B2, rencana B3/B4, penjualan Jul 2026–5 Jan 2027) ke SLMJ
 * lewat API aplikasi, jadi nomor nota, stok, HPP, jurnal, dan Tempo dibuat sama seperti input biasa.
 *
 * Dijalankan di dalam container slmj-app oleh scripts/slmj/remote.sh (bukan dari laptop):
 *   node import.mjs cek|beli|jual|bayar <data.json.gz> [tempo-map.txt]
 * Sesi login = akun Super Admin aktif SLMJ (externalId dari env SIM_OWNER), ditandatangani dengan
 * AUTH_SESSION_SECRET milik container itu sendiri; rahasia tidak pernah dicetak atau keluar container.
 * Aman diulang: pembelian dicatat di state.json, nota memakai clientRequestId SIMB34-<ID order>.
 */
import { createHmac } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const [step, file, mapFile] = process.argv.slice(2);
const BASE = "http://127.0.0.1:3000";
const STATE = "/tmp/slmj-sim/state.json";
const CUSTOMER = "Toko Langsung";
const data = JSON.parse(gunzipSync(readFileSync(file)).toString("utf8"));
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {};
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 1));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rupiah = (n) => `Rp${Math.round(n).toLocaleString("id-ID")}`;

function cookie() {
  const owner = (process.env.SIM_OWNER || "").trim();
  const secret = (process.env.AUTH_SESSION_SECRET || "").trim();
  if (!owner || !secret) throw new Error("Akun Super Admin atau AUTH_SESSION_SECRET tidak tersedia.");
  const payload = Buffer.from(JSON.stringify({ externalId: owner, role: "OWNER", exp: Math.floor(Date.now() / 1000) + 6 * 3600 })).toString("base64url");
  return `aneka_jaya_session=${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`;
}
const COOKIE = cookie();

async function api(method, path, body, attempt = 1) {
  let res;
  try {
    res = await fetch(`${BASE}${path}`, { method, headers: { "Content-Type": "application/json", Cookie: COOKIE }, body: body ? JSON.stringify(body) : undefined, redirect: "manual" });
  } catch (error) {
    if (attempt < 5) { await sleep(2000 * attempt); return api(method, path, body, attempt + 1); }
    throw error;
  }
  if (res.status >= 502 && res.status <= 504 && attempt < 5) { await sleep(3000 * attempt); return api(method, path, body, attempt + 1); }
  const json = await res.json().catch(() => ({ success: false, message: `HTTP ${res.status}` }));
  return { status: res.status, json };
}
async function must(method, path, body, what) {
  const { status, json } = await api(method, path, body);
  if (!json.success) throw new Error(`${what} gagal (HTTP ${status}): ${json.message || "tanpa pesan"}${json.details ? ` ${JSON.stringify(json.details).slice(0, 400)}` : ""}`);
  return json.data;
}

async function context() {
  const types = await must("GET", "/api/tipe", null, "Baca Tipe");
  const tipe = types.find((t) => String(t.code).toUpperCase() === "W" && t.isActive !== false);
  if (!tipe) throw new Error("Tipe W tidak ada di SLMJ.");
  const rekenings = await must("GET", "/api/rekening", null, "Baca Rekening");
  const rekening = rekenings.find((r) => r.id === "cash-w" && r.tipeIds?.includes(tipe.id)) ?? rekenings.find((r) => r.tipeIds?.includes(tipe.id) && r.isActive !== false);
  if (!rekening) throw new Error(`Tidak ada rekening untuk tipe ${tipe.code}.`);
  return { tipe, rekening };
}

async function products() {
  const all = [];
  for (let page = 1; ; page++) {
    const { json } = await api("GET", `/api/inventory/products?page=${page}&pageSize=200`);
    if (!json.success) throw new Error(`Baca Master Barang gagal: ${json.message}`);
    all.push(...json.data);
    if (page >= (json.meta?.totalPages ?? 1)) break;
  }
  return new Map(all.map((p) => [p.sku, p]));
}

async function supplier() {
  if (state.supplierId) return state.supplierId;
  const list = await must("GET", "/api/purchasing/suppliers", null, "Baca supplier");
  const found = (Array.isArray(list) ? list : list.items ?? []).find((s) => s.code === "YWSLM");
  state.supplierId = found?.id ?? (await must("POST", "/api/purchasing/suppliers", { code: "YWSLM", name: "Pemasok Yiwu (simulasi)", country: "CN", currency: "USD", paymentTermsDays: 30 }, "Buat supplier")).id;
  save();
  return state.supplierId;
}

async function buy(ctx) {
  const supplierId = await supplier();
  for (const b of data.batches) {
    const s = (state[b.batch] ??= {});
    const tag = `SIMB34-${b.batch}`;
    if (!s.poId) {
      const po = await must("POST", "/api/purchasing/orders", {
        supplierId, orderDate: b.invoiceDate, expectedDeliveryDate: b.receiptDate, currency: "USD", exchangeRate: b.rate, rateType: "BOOKING",
        items: b.items.map((i) => ({ itemCode: i.sku, itemName: i.name, unit: "Lusin", quantity: i.lusin, unitPriceOriginal: i.usdPerLusin })),
        notes: `${tag} · Batch ${b.batch.slice(1)} invoice ${b.invoice} (simulasi)`
      }, `PO ${b.batch}`);
      Object.assign(s, { poId: po.id, poNumber: po.poNumber, poItems: po.items.map((i) => ({ id: i.id, code: i.itemCode, qty: Number(i.quantity) })) });
      save();
    }
    if (!s.approved) { await must("PATCH", `/api/purchasing/orders/${s.poId}`, { status: "APPROVED" }, `Setujui PO ${b.batch}`); s.approved = true; save(); }
    if (!s.receiptId) {
      const grn = await must("POST", "/api/purchasing/receipts", {
        purchaseOrderId: s.poId, receiptDate: `${b.receiptDate}T08:00:00+07:00`, warehouseName: "GD-UTAMA",
        items: s.poItems.map((i) => ({ purchaseOrderItemId: i.id, quantityReceived: i.qty })), notes: `${tag} · barang tiba, siap dijual`
      }, `Terima barang ${b.batch}`);
      s.receiptId = grn.id; save();
    }
    if (!s.invoiceId) {
      const lastPay = b.payments.map((p) => p.date).sort().at(-1) ?? b.invoiceDate;
      const inv = await must("POST", "/api/purchasing/invoices", {
        supplierInvoiceNumber: b.invoice, purchaseOrderId: s.poId, supplierId, invoiceDate: b.invoiceDate, dueDate: lastPay,
        currency: "USD", exchangeRate: b.rate, subtotalOriginal: b.fobUsd,
        landedCosts: b.landed.map((l) => ({ costType: l.type, description: `${l.label} batch ${b.batch.slice(1)} (${l.date})`, originalCurrency: "IDR", originalAmount: l.amountIdr, exchangeRate: 1, allocationMethod: "BY_VALUE" })),
        notes: `${tag} · simulasi`
      }, `Invoice ${b.batch}`);
      s.invoiceId = inv.id; save();
    }
    if (!s.posted) { await must("POST", `/api/purchasing/invoices/${s.invoiceId}`, {}, `Posting invoice ${b.batch}`); s.posted = true; save(); }
    s.paid ??= [];
    for (const [i, p] of b.payments.entries()) {
      if (s.paid.includes(i)) continue;
      await must("POST", "/api/purchasing/payments", {
        purchaseInvoiceId: s.invoiceId, paymentDate: p.date, rekeningAccountId: ctx.rekening.id,
        amountPaidOriginal: Math.round((p.amountIdr / b.rate) * 10000) / 10000, paymentRate: b.rate, notes: `${tag} · ${p.note}`.slice(0, 500)
      }, `Bayar pemasok ${b.batch} ${p.date}`);
      s.paid.push(i); save();
    }
    console.log(`Pembelian ${b.batch}: PO ${s.poNumber}, ${b.items.length} barang diterima ${b.receiptDate}, invoice ${b.invoice} diposting, ${b.payments.length} pembayaran`);
  }
  for (const p of data.plans) {
    const key = `plan${p.batch}`;
    if (state[key]) continue;
    const po = await must("POST", "/api/purchasing/orders", {
      supplierId, orderDate: p.date, currency: "IDR", exchangeRate: 1,
      items: [{ itemCode: `${p.batch}-RENCANA`, itemName: `Pesanan batch ${p.batch.slice(1)} (rincian barang menyusul)`, unit: "Lot", quantity: 1, unitPriceOriginal: p.amountIdr }],
      notes: `SIMB34-${p.batch} · rencana pesanan dari simulasi, belum ada rincian barang`
    }, `Rencana PO ${p.batch}`);
    await must("PATCH", `/api/purchasing/orders/${po.id}`, { status: "SUBMITTED" }, `Ajukan PO ${p.batch}`);
    state[key] = po.id; save();
    console.log(`Rencana ${p.batch}: PO ${po.poNumber} ${rupiah(p.amountIdr)} (${p.date}), status diajukan, belum diterima`);
  }
}

function salePayload(s, ctx, bySku) {
  return {
    saleDate: s.date, transactionAt: `${s.date}T${s.time}`,
    tipeId: ctx.tipe.id, tipeCodeSnapshot: ctx.tipe.code, tipeNameSnapshot: ctx.tipe.name,
    customerName: CUSTOMER, customerLocation: "Toko", shippingMethod: "di Tempat",
    paymentMethod: s.payment, ...(s.payment === "Tempo" ? { dueDate: s.dueDate } : {}),
    notes: `Impor simulasi ${s.id} · ${s.label}`, clientRequestId: `SIMB34-${s.id}`, allowDuplicate: true,
    items: s.items.map((i) => {
      const p = bySku.get(i.sku);
      return { productRef: p.sku, productId: p.id, productInputMode: "erp", unitSnapshot: p.unit, quantity: i.lusin, unitPrice: i.price, discount: Math.max(0, Math.round(i.lusin * i.price - i.amount)) };
    })
  };
}

async function sell(ctx, dryRun) {
  const bySku = await products();
  const missing = [...new Set(data.sales.flatMap((s) => s.items.map((i) => i.sku)))].filter((sku) => !bySku.has(sku));
  if (missing.length && !dryRun) throw new Error(`Barang belum ada di Master Barang: ${missing.slice(0, 10).join(", ")}`);
  if (dryRun) { console.log(`Barang di file: ${new Set(data.sales.flatMap((s) => s.items.map((i) => i.sku))).size}, sudah ada di SLMJ: ${data.batches.flatMap((b) => b.items).filter((i) => bySku.has(i.sku)).length}`); return; }
  let created = 0, skipped = 0;
  const t0 = Date.now();
  for (let i = 0; i < data.sales.length; i++) {
    const s = data.sales[i];
    const { status, json } = await api("POST", "/api/sales", salePayload(s, ctx, bySku));
    if (!json.success) throw new Error(`Nota ${s.id} (${i + 1}/${data.sales.length}) gagal, HTTP ${status}: ${json.message}${json.details ? ` ${JSON.stringify(json.details).slice(0, 300)}` : ""}`);
    if (json.data?.idempotentReplay) skipped++; else created++;
    if ((i + 1) % 100 === 0 || i + 1 === data.sales.length) console.log(`Penjualan ${i + 1}/${data.sales.length} · baru ${created} · sudah ada ${skipped} · ${s.date} · ${Math.round((Date.now() - t0) / 1000)} dtk`);
  }
}

async function payTempo(ctx) {
  const map = new Map(readFileSync(mapFile, "utf8").split("\n").filter(Boolean).map((l) => l.split("|")).map(([order, id, remaining]) => [order, { id, remaining: Number(remaining) }]));
  const due = data.sales.filter((s) => s.payment === "Tempo" && s.paidOn).sort((a, b) => (a.paidOn + a.id).localeCompare(b.paidOn + b.id));
  let paid = 0, already = 0;
  const t0 = Date.now();
  for (let i = 0; i < due.length; i++) {
    const s = due[i];
    const t = map.get(s.id);
    if (!t) throw new Error(`Tempo untuk nota ${s.id} tidak ditemukan.`);
    if (t.remaining <= 0) { already++; continue; }
    await must("POST", `/api/tempo/${t.id}/pay`, { paymentDate: s.paidOn, amountPaid: t.remaining, paymentMethod: "Cash", rekeningId: ctx.rekening.id, notes: `Pelunasan simulasi ${s.id}` }, `Pelunasan ${s.id}`);
    paid++;
    if ((paid + already) % 200 === 0 || i + 1 === due.length) console.log(`Pelunasan ${i + 1}/${due.length} · baru ${paid} · sudah lunas ${already} · ${s.paidOn} · ${Math.round((Date.now() - t0) / 1000)} dtk`);
  }
}

const ctx = await context();
console.log(`Tipe ${ctx.tipe.code} (${ctx.tipe.name}), rekening ${ctx.rekening.name ?? ctx.rekening.id}, customer "${CUSTOMER}"`);
if (step === "cek") await sell(ctx, true);
else if (step === "beli") await buy(ctx);
else if (step === "jual") await sell(ctx, false);
else if (step === "bayar") await payTempo(ctx);
else throw new Error(`Langkah tidak dikenal: ${step}`);
