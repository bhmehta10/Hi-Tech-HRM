import "@fontsource-variable/inter";
import "@fontsource-variable/plus-jakarta-sans";
import "./globals.css";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { currentUser } from "@/lib/server/auth";
import { Nav, type NavItem } from "@/components/Nav";
import { Icon } from "@/components/Icon";
import { Avatar } from "@/components/ui";

export const metadata: Metadata = { title: "Hi-Tech HRM", description: "Attendance, leave and payroll inputs" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#12163a" };

const ROLE_LABEL = { ADMIN: "HR admin", MANAGER: "Manager", EMPLOYEE: "Employee" } as const;

function Brand() {
  return (
    <Link href="/" className="brand">
      <span className="brand-mark">HT</span>
      Hi-Tech HRM
    </Link>
  );
}

// A POST form, not a link: Next.js prefetches links, which would sign people out.
function SignOut() {
  return (
    <form action="/logout" method="post">
      <button className="icon-btn" title="Sign out" aria-label="Sign out"><Icon name="logout" /></button>
    </form>
  );
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  const isAdmin = user?.role === "ADMIN";
  const canApprove = user && user.role !== "EMPLOYEE";
  const items: NavItem[] = [
    { href: "/", label: "Home", icon: "home" },
    { href: "/attendance", label: "Attendance", icon: "clock" },
    { href: "/leave", label: "Leave", icon: "calendar" },
    ...(canApprove ? [{ href: "/approvals", label: "Approvals", icon: "check" }] : []),
    ...(isAdmin
      ? [
          { href: "/admin/employees", label: "Employees", icon: "users", group: "Manage" },
          { href: "/admin/reports", label: "Reports", icon: "chart", group: "Manage" },
          { href: "/admin/setup", label: "Setup", icon: "settings", group: "Manage" },
        ]
      : []),
  ];
  return (
    <html lang="en">
      <body>
        {user ? (
          <div className="shell">
            <aside className="side">
              <Brand />
              <Nav items={items} />
              <div className="side-foot">
                <Avatar name={user.name} />
                <div className="who"><b>{user.name}</b><span>{ROLE_LABEL[user.role]}</span></div>
                <SignOut />
              </div>
            </aside>
            <div className="content">
              <div className="mobile-top"><Brand /><SignOut /></div>
              <main>{children}</main>
            </div>
          </div>
        ) : (
          children
        )}
      </body>
    </html>
  );
}
