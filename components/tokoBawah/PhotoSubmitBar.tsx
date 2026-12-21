"use client";

import { useRef } from "react";
import { focusRing } from "@/components/tokoBawah/photo";

/** Tombol bawah yang selalu terlihat: tekan, kamera terbuka, foto langsung dikirim. */
export function PhotoSubmitBar({ id, label, idleLabel, hint, busy, disabled, message, onPhoto }: {
  id: string;
  label: string;
  idleLabel: string;
  hint?: string | null;
  busy: boolean;
  disabled: boolean;
  message: { tone: "ok" | "error"; text: string } | null;
  onPhoto: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="sticky bottom-0 z-20 -mx-4 mt-4 border-t border-slate-200 bg-white/95 px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-3 shadow-[0_-4px_12px_rgba(15,23,42,0.06)] backdrop-blur sm:mx-0 sm:rounded-xl sm:border">
      {message && <p role={message.tone === "error" ? "alert" : "status"} className={`mb-2 text-sm font-medium ${message.tone === "error" ? "text-red-700" : "text-emerald-800"}`}>{message.text}</p>}
      <input ref={input} id={id} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden="true"
        onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) onPhoto(file); }} />
      <button
        type="button"
        disabled={busy || disabled}
        onClick={() => input.current?.click()}
        className={`min-h-14 w-full rounded-xl bg-brand-700 px-4 text-base font-bold text-white hover:bg-brand-800 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-700 ${focusRing}`}
      >
        {busy ? "Mengirim…" : disabled ? idleLabel : label}
      </button>
      {hint && !busy && <p className="mt-1 text-center text-xs text-slate-700">{hint}</p>}
    </div>
  );
}
