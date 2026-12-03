import { redirect } from "next/navigation";
import { changeOwnPassword, currentUser, MIN_PASSWORD } from "@/lib/server/auth";
import { audit } from "@/lib/server/audit";
import { Alert, CardHead, PageHead } from "@/components/ui";

export const dynamic = "force-dynamic";

const MESSAGES: Record<string, string> = {
  wrong: "Your current password is not right. Please try again.",
  short: `The new password needs ${MIN_PASSWORD} or more characters.`,
  mismatch: "The two new passwords don't match.",
  same: "Please choose a password different from the one HR gave you.",
};

export default async function PasswordPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/login");
  const { msg } = await searchParams;

  async function change(form: FormData) {
    "use server";
    const u = await currentUser();
    if (!u) redirect("/login");
    const result = await changeOwnPassword(
      u.id,
      String(form.get("current") ?? ""),
      String(form.get("next") ?? ""),
      String(form.get("confirm") ?? ""),
    );
    if (result !== "ok") redirect(`/password?msg=${result}`);
    await audit(u.id, "change-password", "Employee", u.id);
    redirect(u.mustChangePassword ? "/" : "/password?msg=changed");
  }

  return (
    <>
      <PageHead
        title={user.mustChangePassword ? "Choose your own password" : "Change password"}
        sub={user.mustChangePassword ? "You signed in with the password HR gave you. Pick your own to continue." : "Use at least 8 characters that only you know."}
      />
      <div className="card" style={{ maxWidth: 480 }}>
        <CardHead icon="lock" title="Password" />
        {msg === "changed" && <Alert>Your password has been changed.</Alert>}
        {msg && MESSAGES[msg] && <Alert kind="error">{MESSAGES[msg]}</Alert>}
        <form action={change} className="stack">
          <label>{user.mustChangePassword ? "Password HR gave you" : "Current password"}<input name="current" type="password" required autoComplete="current-password" /></label>
          <label>New password<input name="next" type="password" minLength={MIN_PASSWORD} required autoComplete="new-password" placeholder={`${MIN_PASSWORD}+ characters`} /></label>
          <label>Type the new password again<input name="confirm" type="password" minLength={MIN_PASSWORD} required autoComplete="new-password" /></label>
          <button type="submit">Save password</button>
        </form>
      </div>
    </>
  );
}
