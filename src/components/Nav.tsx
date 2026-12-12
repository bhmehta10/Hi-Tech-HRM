"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "./Icon";

/** primary: shown in the phone's bottom bar; everything else sits under "More" on phones. */
export interface NavItem { href: string; label: string; icon: string; group?: string; primary?: boolean }

/** Sidebar on desktop; on phones a bottom bar of the main pages plus a "More" sheet. Highlights the current page. */
export function Nav({ items }: { items: NavItem[] }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const isActive = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  const more = items.filter((it) => !it.primary);
  const moreActive = more.some((it) => isActive(it.href));

  const link = (it: NavItem, cls?: string) => {
    const active = isActive(it.href);
    return (
      <Link key={it.href} href={it.href} className={[cls, active ? "active" : ""].filter(Boolean).join(" ") || undefined} aria-current={active ? "page" : undefined}>
        <Icon name={it.icon} strong={active} />
        <span className="nav-text">{it.label}</span>
      </Link>
    );
  };

  let lastGroup: string | undefined;
  return (
    <nav className="nav">
      {items.map((it) => {
        const label = it.group && it.group !== lastGroup ? <div className="nav-label">{it.group}</div> : null;
        lastGroup = it.group;
        return (
          <span key={it.href} style={{ display: "contents" }}>
            {label}
            {link(it, it.primary ? undefined : "desk-only")}
          </span>
        );
      })}
      {more.length > 0 && (
        <button type="button" className={`nav-more ${moreActive || open ? "active" : ""}`} aria-expanded={open} aria-controls="more-sheet" onClick={() => setOpen((o) => !o)}>
          <Icon name={open ? "close" : "menu"} />
          More
        </button>
      )}
      {open && (
        <>
          <div className="more-backdrop" onClick={() => setOpen(false)} aria-hidden="true" />
          <div className="more-sheet" id="more-sheet" role="dialog" aria-label="More pages">
            {(() => {
              let g: string | undefined = "__start";
              return more.map((it) => {
                const head = it.group !== g ? <div className="more-label">{it.group ?? "My account"}</div> : null;
                g = it.group;
                return <span key={it.href} style={{ display: "contents" }}>{head}{link(it)}</span>;
              });
            })()}
          </div>
        </>
      )}
    </nav>
  );
}
