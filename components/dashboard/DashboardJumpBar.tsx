/** Pintasan ke bagian dashboard; menempel di bawah bar menu supaya tidak perlu menggulir jauh. */
export function DashboardJumpBar({ links }: { links: { href: string; label: string }[] }) {
  if (links.length < 2) return null;
  return (
    <nav
      aria-label="Bagian dashboard"
      className="sticky top-0 z-20 -mx-4 mt-4 border-b border-slate-200 bg-[#f6f6f5]/95 px-4 py-2 backdrop-blur sm:mx-0 sm:rounded-xl sm:border sm:px-2"
    >
      <ul className="flex gap-1.5 overflow-x-auto">
        {links.map((link) => (
          <li key={link.href} className="shrink-0">
            <a
              href={link.href}
              className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-slate-700 hover:bg-white hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              {link.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
