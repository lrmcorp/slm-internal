"use client";

import { useCallback, useState, type ComponentProps } from "react";
import Link from "next/link";
import { PenjualanForm } from "@/components/forms/PenjualanForm";

type FormProps = Omit<ComponentProps<typeof PenjualanForm>, "storageKey" | "onSaved" | "onCustomerNameChange" | "sale">;
type Saved = { id: string; transactionNumber?: string; customerName: string; isDraft: boolean };
type Tab = { key: string; number: number; customerName: string; saved?: Saved };

const MAX_TABS = 5;
const BASE_KEY = "aneka-jaya-draft-penjualan";

/** Judul tab: nama customer bila sudah diisi (bukan Walk In bawaan), kalau tidak "Nota N". */
export function tabLabel(tab: Pick<Tab, "number" | "customerName">) {
  const name = tab.customerName.trim();
  return name && name.toLowerCase() !== "walk in" ? name : `Nota ${tab.number}`;
}

/**
 * Beberapa nota sekaligus: tiap tab adalah Input Penjualan sendiri (tersimpan otomatis ke Draft masing-masing).
 * Tab lain tetap terbuka saat satu nota difinalkan, jadi dua customer yang datang bersamaan bisa dilayani berdampingan.
 */
export function MultiPenjualanForm(props: FormProps) {
  const [tabs, setTabs] = useState<Tab[]>([{ key: "t1", number: 1, customerName: "" }]);
  const [active, setActive] = useState("t1");
  const [counter, setCounter] = useState(1);

  const addTab = () => {
    if (tabs.filter((tab) => !tab.saved).length >= MAX_TABS) return;
    const number = counter + 1;
    const key = `t${number}`;
    setCounter(number);
    setTabs((current) => [...current, { key, number, customerName: "" }]);
    setActive(key);
  };

  const closeTab = (key: string) => {
    const index = tabs.findIndex((tab) => tab.key === key);
    const next = tabs.filter((tab) => tab.key !== key);
    if (!next.length) {
      const number = counter + 1;
      setCounter(number);
      setTabs([{ key: `t${number}`, number, customerName: "" }]);
      setActive(`t${number}`);
      return;
    }
    setTabs(next);
    if (key === active) setActive(next[Math.max(0, index - 1)].key);
  };

  const updateTab = useCallback((key: string, patch: Partial<Tab>) => {
    setTabs((current) => {
      const target = current.find((tab) => tab.key === key);
      if (!target || Object.entries(patch).every(([field, value]) => target[field as keyof Tab] === value)) return current;
      return current.map((tab) => (tab.key === key ? { ...tab, ...patch } : tab));
    });
  }, []);

  const openCount = tabs.filter((tab) => !tab.saved).length;

  return (
    <div>
      <div role="tablist" aria-label="Nota yang sedang diinput" className="-mx-4 mb-4 flex items-center gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
        {tabs.map((tab) => {
          const selected = tab.key === active;
          return (
            <div key={tab.key} className={`flex shrink-0 items-center rounded-lg border ${selected ? "border-brand-700 bg-white shadow-xs" : "border-slate-300 bg-slate-50"}`}>
              <button
                type="button"
                role="tab"
                id={`nota-tab-${tab.key}`}
                aria-selected={selected}
                aria-controls={`nota-panel-${tab.key}`}
                onClick={() => setActive(tab.key)}
                className={`min-h-11 max-w-[11rem] truncate px-3 text-sm font-semibold ${selected ? "text-slate-900" : "text-slate-600"}`}
              >
                {tab.saved && !tab.saved.isDraft && <span className="mr-1 text-brand-700">Selesai ·</span>}
                {tabLabel(tab)}
              </button>
              {tabs.length > 1 && (
                <button
                  type="button"
                  onClick={() => closeTab(tab.key)}
                  aria-label={`Tutup ${tabLabel(tab)}`}
                  className="min-h-11 min-w-9 border-l border-slate-200 px-2 text-base text-slate-500 hover:text-slate-900"
                >
                  ×
                </button>
              )}
            </div>
          );
        })}
        <button
          type="button"
          onClick={addTab}
          disabled={openCount >= MAX_TABS}
          className="min-h-11 shrink-0 rounded-lg border border-dashed border-slate-400 px-3 text-sm font-semibold text-slate-700 hover:bg-white disabled:opacity-50"
        >
          + Nota baru
        </button>
      </div>
      {tabs.length > 1 && (
        <p className="-mt-2 mb-4 text-xs text-slate-500">Tiap nota tersimpan otomatis di Draft. Tutup tab tidak menghapus drafnya.</p>
      )}

      {tabs.map((tab) => (
        <div key={tab.key} id={`nota-panel-${tab.key}`} role="tabpanel" aria-labelledby={`nota-tab-${tab.key}`} hidden={tab.key !== active}>
          {tab.saved ? (
            <SavedPanel saved={tab.saved} onClose={() => closeTab(tab.key)} onNew={addTab} canAdd={openCount < MAX_TABS} />
          ) : (
            <PenjualanForm
              {...props}
              copiedSale={tab.number === 1 ? props.copiedSale : undefined}
              storageKey={tab.number === 1 ? BASE_KEY : `${BASE_KEY}:${tab.key}`}
              onCustomerNameChange={(name) => updateTab(tab.key, { customerName: name })}
              onSaved={(saved) => updateTab(tab.key, { saved, customerName: saved.customerName })}
            />
          )}
        </div>
      ))}
    </div>
  );
}

function SavedPanel({ saved, onClose, onNew, canAdd }: { saved: Saved; onClose: () => void; onNew: () => void; canAdd: boolean }) {
  const name = saved.customerName || "Walk In";
  return (
    <section className="aj-surface rounded-xl border border-slate-200 bg-white p-5" aria-live="polite">
      <h3 className="text-lg font-bold text-slate-900">
        {saved.isDraft ? `Draft untuk ${name} tersimpan` : `Nota ${saved.transactionNumber || ""} untuk ${name} tersimpan`}
      </h3>
      <p className="mt-1 text-sm text-slate-600">
        {saved.isDraft ? "Stok belum dipotong. Lanjutkan nanti dari halaman Draft." : "Stok sudah dipotong. Buka nota untuk dicetak atau dikirim."}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        {!saved.isDraft && saved.id && (
          <Link
            href={`/penjualan/${encodeURIComponent(saved.id)}/invoice?created=1`}
            target="_blank"
            className="inline-flex min-h-11 items-center rounded-lg bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800"
          >
            Buka nota
          </Link>
        )}
        {saved.isDraft && (
          <Link href="/penjualan/draft" target="_blank" className="inline-flex min-h-11 items-center rounded-lg bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800">
            Lihat Draft
          </Link>
        )}
        <button type="button" onClick={onClose} className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50">
          Tutup tab
        </button>
        {canAdd && (
          <button type="button" onClick={onNew} className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50">
            Nota baru
          </button>
        )}
      </div>
    </section>
  );
}
