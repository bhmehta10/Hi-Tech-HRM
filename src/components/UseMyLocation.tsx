"use client";
import { useState } from "react";
import { Icon } from "./Icon";

/** A location box HR can type or paste into, with a button that fills in where the phone is now. */
export function UseMyLocation({ name, defaultValue = "" }: { name: string; defaultValue?: string }) {
  const [value, setValue] = useState(defaultValue);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function locate() {
    if (!("geolocation" in navigator)) { setNote("This browser cannot share its location."); return; }
    setBusy(true);
    setNote(null);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setBusy(false);
        setValue(`${p.coords.latitude.toFixed(6)}, ${p.coords.longitude.toFixed(6)}`);
        setNote(`Filled in (accurate to about ${Math.round(p.coords.accuracy)} m). Press Save to keep it.`);
      },
      (e) => {
        setBusy(false);
        setNote(e.code === e.PERMISSION_DENIED ? "Location is blocked for this site in the browser settings." : "Could not find the location. Turn on GPS and try again.");
      },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
  }

  return (
    <span style={{ display: "grid", gap: 6 }}>
      <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input name={name} value={value} onChange={(e) => setValue(e.target.value)} placeholder="Google Maps link, or 19.2183, 72.9781" required style={{ flex: "1 1 240px" }} />
        <button type="button" className="secondary" onClick={locate} disabled={busy}><Icon name="pin" />{busy ? "Finding…" : "Use my current location"}</button>
      </span>
      {note && <span className="muted">{note}</span>}
    </span>
  );
}
