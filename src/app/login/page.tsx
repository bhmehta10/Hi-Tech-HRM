import { redirect } from "next/navigation";
import { login } from "@/lib/server/auth";
import { LOCK_MINUTES } from "@/lib/server/sign-in-limit";
import { Icon } from "@/components/Icon";
import { Alert } from "@/components/ui";
import { Logo } from "@/components/Logo";
import { InstallApp } from "@/components/InstallApp";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  async function doLogin(form: FormData) {
    "use server";
    const result = await login(String(form.get("code") ?? "").trim(), String(form.get("password") ?? ""));
    redirect(result === "ok" ? "/" : `/login?error=${result}`);
  }
  return (
    <div className="auth">
      <section className="auth-art">
        <div><Logo variant="white-since" height={64} /></div>
        <div>
          <h1>Attendance and leave, without the paperwork.</h1>
          <p>Punches arrive straight from the fingerprint machine. Leave, approvals and payroll numbers are all in one place.</p>
          <ul>
            <li><Icon name="clock" />Live attendance from the biometric device</li>
            <li><Icon name="calendar" />Apply for leave and get approvals online</li>
            <li><Icon name="chart" />Payroll-ready monthly reports for Tally</li>
          </ul>
        </div>
        <div className="tagline">Smart chemistry. Trusted legacy.</div>
      </section>
      <section className="auth-form">
        <div className="box">
          <div className="brand"><Logo height={30} /><span>HRM</span></div>
          <h2>Welcome back</h2>
          <p className="muted" style={{ marginBottom: 22 }}>Sign in with your first name.</p>
          {error === "locked" && <Alert kind="error">Too many wrong passwords, so this login is locked. Wait {LOCK_MINUTES} minutes, or ask your HR admin to unlock it.</Alert>}
          {error && error !== "locked" && <Alert kind="error">Wrong name or password. Please try again.</Alert>}
          <form action={doLogin} className="stack">
            <label>Login name<input name="code" placeholder="Your first name, e.g. rahul" autoCapitalize="none" autoCorrect="off" spellCheck={false} required autoComplete="username" autoFocus /></label>
            <label>Password<input name="password" type="password" required autoComplete="current-password" /></label>
            <button type="submit">Sign in</button>
          </form>
          <p className="muted" style={{ marginTop: 18, textAlign: "center" }}>Forgot your password? Ask your HR admin to reset it.</p>
          <InstallApp />
        </div>
      </section>
    </div>
  );
}
