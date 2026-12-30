"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Icon } from "./Icon";

/** Screens that are not in the menu but still need a title in the phone header. */
const EXTRA: Record<string, string> = {
  "/admin/phone-punch": "Phone punch",
  "/salary/": "Salary slip",
  "/admin/employees/": "Employee",
  "/admin/onboarding/person/": "Employee",
  "/admin/onboarding/policies/": "Policy",
  "/documents/policy/": "Policy",
};

/**
 * Phone app header. Home shows the Hi-Tech logo; other screens show the screen's name,
 * which slides in once the page's big title scrolls away (like native iPhone/Android apps).
 * Screens one level down (a salary slip, one employee) get a back arrow.
 */
export function MobileTop({ items, logo, children }: { items: { href: string; label: string }[]; logo: React.ReactNode; children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 36);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, [path]);

  const home = path === "/";
  const extra = Object.entries(EXTRA).find(([p]) => path.startsWith(p) && path !== p.replace(/\/$/, ""));
  const match = items.filter((it) => it.href !== "/" && path.startsWith(it.href)).sort((a, b) => b.href.length - a.href.length)[0];
  const title = extra?.[1] ?? match?.label ?? "Hi-Tech HRM";
  const parent = extra ? (match?.href ?? "/") : null;
  const back = () => (window.history.length > 1 ? router.back() : router.push(parent ?? "/"));

  return (
    <div className={`mobile-top ${scrolled ? "scrolled" : ""} ${home ? "is-home" : ""}`}>
      {home ? (
        logo
      ) : (
        <>
          {parent ? (
            <button type="button" className="icon-btn top-back" onClick={back} aria-label="Back"><Icon name="back" strong /></button>
          ) : (
            <Link href="/" className="top-mark" aria-label="Home">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/icons/icon-192.png" alt="" width={30} height={30} />
            </Link>
          )}
          <span className={`top-title ${parent || scrolled ? "show" : ""}`}>{title}</span>
        </>
      )}
      {children}
    </div>
  );
}
