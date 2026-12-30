import "@fontsource-variable/inter";
import "@fontsource-variable/montserrat";
import "./globals.css";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { currentUser } from "@/lib/server/auth";
import { Nav, type NavItem } from "@/components/Nav";
import { Icon } from "@/components/Icon";
import { Avatar } from "@/components/ui";
import { Logo } from "@/components/Logo";
import { AppRuntime } from "@/components/AppRuntime";
import { MobileTop } from "@/components/MobileTop";
import { LaunchScreen, launchScript } from "@/components/LaunchScreen";

export const metadata: Metadata = {
  title: "Hi-Tech HRM",
  description: "Attendance, leave and payroll inputs for Hi-Tech Chemicals Converters Pvt. Ltd.",
  applicationName: "Hi-Tech HRM",
  // iPhone: "Add to Home Screen" opens full screen with this name under the icon.
  appleWebApp: { capable: true, title: "Hi-Tech HRM", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};
// The phone's status bar takes the top bar's colour, so the app looks edge to edge.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#191b20" },
  ],
};

const ROLE_LABEL = { ADMIN: "HR admin", MANAGER: "Manager", EMPLOYEE: "Employee" } as const;

function Brand({ onDark }: { onDark?: boolean }) {
  return (
    <Link href="/" className="brand" aria-label="Hi-Tech HRM home">
      <Logo variant={onDark ? "white" : "auto"} height={onDark ? 30 : 24} />
      <span>HRM</span>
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
  const items: NavItem[] = user?.mustChangePassword ? [{ href: "/password", label: "Choose password", icon: "lock", primary: true }] : [
    { href: "/", label: "Home", icon: "home", primary: true },
    { href: "/attendance", label: "Attendance", icon: "clock", primary: true },
    { href: "/leave", label: "Leave", icon: "calendar", primary: true },
    // On phones the fourth button is Approvals for approvers, Salary slips for everyone else.
    { href: "/salary", label: "Salary slips", icon: "rupee", primary: !canApprove },
    { href: "/visits", label: "Customer visits", icon: "briefcase" },
    ...(canApprove ? [{ href: "/approvals", label: "Approvals", icon: "check", primary: true }] : []),
    { href: "/documents", label: "Documents and policies", icon: "file" },
    { href: "/password", label: "My password", icon: "lock" },
    ...(isAdmin
      ? [
          { href: "/admin/employees", label: "Employees", icon: "users", group: "Manage" },
          { href: "/admin/onboarding", label: "Onboarding", icon: "shield", group: "Manage" },
          { href: "/admin/reports", label: "Reports", icon: "chart", group: "Manage" },
          { href: "/admin/payroll", label: "Salary", icon: "rupee", group: "Manage" },
          { href: "/admin/email", label: "Email and backup", icon: "mail", group: "Manage" },
          { href: "/admin/setup", label: "Setup", icon: "settings", group: "Manage" },
        ]
      : []),
  ];
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: launchScript }} />
      </head>
      <body>
        <LaunchScreen />
        <AppRuntime />
        {user ? (
          <div className="shell">
            <aside className="side">
              <Brand onDark />
              <Nav items={items} />
              <div className="side-foot">
                <Avatar name={user.name} />
                <div className="who"><b>{user.name}</b><span>{ROLE_LABEL[user.role]}</span></div>
                <SignOut />
              </div>
            </aside>
            <div className="content">
              <MobileTop items={items.map(({ href, label }) => ({ href, label }))} logo={<Brand />}>
                <span className="me-chip" title={user.name}><Avatar name={user.name} /></span>
                <SignOut />
              </MobileTop>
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
