"use client";

import { useState } from "react";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { STAFF_ROLES } from "@/lib/cctv/peopleFormat";

const OTHER = "\u0000lain";

type Props = { names: string[]; name: string; role: string; onName: (name: string) => void; onRole: (role: string) => void };

/** Pilihan karyawan dan bagian. "Nama lain" untuk orang yang belum ada di data MKR. */
export function StaffIdentityFields({ names, name, role, onName, onRole }: Props) {
  const listed = names.find((option) => option.toLowerCase() === name.trim().toLowerCase());
  const [typing, setTyping] = useState(names.length === 0 || (name !== "" && !listed));

  return (
    <>
      <div className="grid min-w-0 gap-2">
        {names.length > 0 && (
          <label className="min-w-0 text-sm font-semibold text-slate-700">
            Karyawan
            <Select
              className="mt-1 min-h-11"
              value={typing ? OTHER : listed ?? ""}
              onChange={(e) => {
                const other = e.target.value === OTHER;
                setTyping(other);
                onName(other ? "" : e.target.value);
              }}
              required
            >
              <option value="" disabled>Pilih karyawan</option>
              {names.map((option) => <option key={option} value={option}>{option}</option>)}
              <option value={OTHER}>Nama lain</option>
            </Select>
          </label>
        )}
        {typing && (
          <label className="min-w-0 text-sm font-semibold text-slate-700">
            {names.length ? "Tulis namanya" : "Nama"}
            <Input className="mt-1 min-h-11" value={name} onChange={(e) => onName(e.target.value)} maxLength={80} required autoComplete="off" />
          </label>
        )}
      </div>
      <label className="text-sm font-semibold text-slate-700">
        Bagian
        <Select className="mt-1 min-h-11" value={role} onChange={(e) => onRole(e.target.value)} required>
          <option value="" disabled>Pilih bagian</option>
          {Object.entries(STAFF_ROLES).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </Select>
      </label>
    </>
  );
}
