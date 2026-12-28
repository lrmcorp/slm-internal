"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { RoleSubject } from "@/lib/auth/roles";
import { useBrand } from "@/components/brand/BrandProvider";
import { activeNavSection, visibleNavSections } from "./navigation";
import type { NavBadges } from "@/lib/layout/navBadges";

/** Tab halaman di dalam modul yang sedang dibuka; tidak tampil untuk modul satu halaman. */
export function SectionTabs({ role, badges = {} }: { role: RoleSubject; badges?: NavBadges }) {
  const pathname = usePathname();
  const brand = useBrand();
  const sections = visibleNavSections(role, { cctv: brand.cctvEnabled, deliveryOrders: brand.deliveryOrdersEnabled }).flatMap((g) => g.sections);
  const { section, href: activeHref } = activeNavSection(pathname, sections);
  if (!section || section.links.length < 2) return null;
  return (
    <nav aria-label={`Halaman ${section.label}`} className="-mx-5 mb-6 overflow-x-auto border-b border-slate-200 px-5 sm:mx-0 sm:px-0">
      <ul className="flex min-w-max gap-1">
        {section.links.map((link) => {
          const active = link.href === activeHref;
          return (
            <li key={link.href}>
              <Link
                href={link.href}
                aria-current={active ? "page" : undefined}
                className={`inline-flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 text-sm font-semibold transition ${
                  active ? "border-brand-700 text-brand-800" : "border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900"
                }`}
              >
                {link.label}
                {badges[`tab:${link.href}`]?.count ? (
                  <span title={badges[`tab:${link.href}`]!.title} className="ml-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-rose-600 px-1.5 text-xs font-bold tabular-nums text-white">
                    {badges[`tab:${link.href}`]!.count}
                    <span className="sr-only"> ({badges[`tab:${link.href}`]!.title})</span>
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
