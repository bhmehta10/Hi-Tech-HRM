import { redirect } from "next/navigation";
import { login } from "@/lib/server/auth";
import { Icon } from "@/components/Icon";
import { Alert } from "@/components/ui";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  async function doLogin(form: FormData) {
    "use server";
    const ok = await login(String(form.get("code") ?? "").trim(), String(form.get("password") ?? ""));
    redirect(ok ? "/" : "/login?error=1");
  }
  return (
    <div className="auth">
      <section className="auth-art">
        <div className="brand" style={{ padding: 0 }}><span className="brand-mark">HT</span>Hi-Tech HRM</div>
        <div>
          <h1>Attendance and leave, without the paperwork.</h1>
          <p>Punches arrive straight from the fingerprint machine. Leave, approvals and payroll numbers are all in one place.</p>
          <ul>
            <li><Icon name="clock" />Live attendance from the biometric device</li>
            <li><Icon name="calendar" />Apply for leave and get approvals online</li>
            <li><Icon name="chart" />Payroll-ready monthly reports for Tally</li>
          </ul>
        </div>
        <div style={{ color: "#8f98c6", fontSize: 13 }}>Secure sign-in · Your data stays with your company</div>
      </section>
      <section className="auth-form">
        <div className="box">
          <div className="brand"><span className="brand-mark">HT</span>Hi-Tech HRM</div>
          <h2>Welcome back</h2>
          <p className="muted" style={{ marginBottom: 22 }}>Sign in with your employee code or email.</p>
          {error && <Alert kind="error">Wrong code or password. Please try again.</Alert>}
          <form action={doLogin} className="stack">
            <label>Employee code or email<input name="code" required autoComplete="username" autoFocus /></label>
            <label>Password<input name="password" type="password" required autoComplete="current-password" /></label>
            <button type="submit">Sign in</button>
          </form>
          <p className="muted" style={{ marginTop: 18, textAlign: "center" }}>Forgot your password? Ask your HR admin to reset it.</p>
        </div>
      </section>
    </div>
  );
}
