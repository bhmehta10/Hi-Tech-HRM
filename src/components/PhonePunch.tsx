"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { phonePunch } from "@/app/punch/actions";
import { fmtDistance } from "@/lib/domain/geo";
import { Icon } from "./Icon";

type Msg = { kind: "ok" | "error" | "warn"; text: string } | null;

const istTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });

/**
 * Punch In / Punch Out from the phone. Asks the phone for its position, then the server
 * checks it is within a work site's radius and records the punch at the server's time.
 */
export function PhonePunch({ punchedToday, lastPunch }: { punchedToday: number; lastPunch: string | null }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [locating, setLocating] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const isIn = punchedToday === 0;
  const label = isIn ? "Punch in" : "Punch out";

  function punch() {
    setMsg(null);
    if (!("geolocation" in navigator)) {
      setMsg({ kind: "error", text: "This phone's browser cannot share its location. Please try Chrome." });
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocating(false);
        start(async () => {
          const r = await phonePunch({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracyM: p.coords.accuracy });
          if (r.ok) {
            navigator.vibrate?.(25);
            setMsg({
              kind: "ok",
              text: r.repeat
                ? `Already recorded at ${istTime(r.time)} (${r.site}). Taps within 2 minutes count once.`
                : `${label} recorded at ${istTime(r.time)} at ${r.site}.`,
            });
            router.refresh();
          } else {
            setMsg({ kind: r.reason === "inaccurate" ? "warn" : "error", text: refusal(r.reason, r.site, r.distanceM) });
          }
        });
      },
      (err) => {
        setLocating(false);
        setMsg({
          kind: "error",
          text:
            err.code === err.PERMISSION_DENIED
              ? "Location is blocked for this site. Allow location for hrm.hitechchemicals.in in your browser settings, then try again."
              : "Could not find your location. Turn on Location (GPS), step near a window or outside, and try again.",
        });
      },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
  }

  return (
    <div className="phone-punch">
      <button type="button" className={isIn ? "good" : undefined} onClick={punch} disabled={busy || locating}>
        <Icon name="pin" />
        {locating ? "Finding your location…" : busy ? "Saving…" : label}
      </button>
      <p className="muted" style={{ margin: "8px 0 0" }}>
        {lastPunch ? `Last phone punch today: ${istTime(lastPunch)}. ` : ""}
        Works only at the work site. Your location is checked once, when you press the button.
      </p>
      {msg && <div className={`alert ${msg.kind === "ok" ? "" : msg.kind}`} role="status" style={{ marginTop: 12 }}><Icon name={msg.kind === "ok" ? "check" : "alert"} /><div>{msg.text}</div></div>}
    </div>
  );
}

function refusal(reason: string, site?: string, d?: number) {
  switch (reason) {
    case "too-far":
      return `You are ${d !== undefined ? fmtDistance(d) : "too far"} from ${site ?? "the work site"}. Punching is allowed only at the site.`;
    case "inaccurate":
      return "Your phone is not sure of its location yet. Turn on Location (GPS), step outside or near a window, wait a few seconds and try again.";
    case "no-sites":
      return "No work site has been set up yet. Please ask HR.";
    case "not-allowed":
      return "Phone punching is not turned on for you. Please ask HR.";
    case "locked":
      return "This month is locked for payroll. Please ask HR.";
    default:
      return "Could not read your location. Please try again.";
  }
}
