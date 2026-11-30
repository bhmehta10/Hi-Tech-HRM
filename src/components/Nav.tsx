"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "./Icon";

export interface NavItem { href: string; label: string; icon: string; group?: string }

/** Sidebar on desktop, bottom tab bar on phones. Highlights the current page. */
export function Nav({ items }: { items: NavItem[] }) {
  const path = usePathname();
  let lastGroup: string | undefined;
  return (
    <nav className="nav">
      {items.map((it) => {
        const active = it.href === "/" ? path === "/" : path.startsWith(it.href);
        const label = it.group && it.group !== lastGroup ? <div key={it.group} className="nav-label">{it.group}</div> : null;
        lastGroup = it.group;
        return (
          <span key={it.href} style={{ display: "contents" }}>
            {label}
            <Link href={it.href} className={active ? "active" : undefined} aria-current={active ? "page" : undefined}>
              <Icon name={it.icon} />
              {it.label}
            </Link>
          </span>
        );
      })}
    </nav>
  );
}
