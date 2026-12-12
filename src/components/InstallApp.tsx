"use client";
import { useEffect, useState } from "react";
import { Icon } from "./Icon";

interface InstallPrompt extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> }

const HIDE_KEY = "hrm-install-hidden-until";
type Mode = "none" | "prompt" | "ios" | "android";

/** "Get the app" card for phones. Android Chrome: one tap installs. iPhone: shows the two Safari steps.
 *  Hidden inside the installed app, on computers, and for two weeks after "Not now". */
export function InstallApp() {
  const [mode, setMode] = useState<Mode>("none");
  const [evt, setEvt] = useState<InstallPrompt | null>(null);

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
    const phone = window.matchMedia("(max-width: 860px)").matches;
    if (standalone || !phone || Number(localStorage.getItem(HIDE_KEY) ?? 0) > Date.now()) return;
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
    if (ios) { setMode("ios"); return; }
    const onPrompt = (e: Event) => { e.preventDefault(); setEvt(e as InstallPrompt); setMode("prompt"); };
    const onInstalled = () => setMode("none");
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    // Browsers that never offer one-tap install (or before Chrome decides to): show the menu steps.
    const t = setTimeout(() => setMode((m) => (m === "none" && /Android/.test(ua) ? "android" : m)), 2500);
    return () => { window.removeEventListener("beforeinstallprompt", onPrompt); window.removeEventListener("appinstalled", onInstalled); clearTimeout(t); };
  }, []);

  if (mode === "none") return null;
  const hide = () => { localStorage.setItem(HIDE_KEY, String(Date.now() + 14 * 86_400_000)); setMode("none"); };
  const install = async () => {
    if (!evt) return;
    await evt.prompt();
    const { outcome } = await evt.userChoice;
    if (outcome === "accepted") setMode("none");
  };

  return (
    <div className="install-card" role="region" aria-label="Install the app">
      <img src="/icons/icon-192.png" alt="" width={48} height={48} />
      <div className="install-text">
        <b>Get the Hi-Tech HRM app</b>
        {mode === "prompt" && <span>Opens full screen from your home screen, like any other app.</span>}
        {mode === "ios" && (
          <span>In Safari, tap <b className="ios-share" aria-label="Share">Share <ShareGlyph /></b> then <b>Add to Home Screen</b>.</span>
        )}
        {mode === "android" && <span>In Chrome, tap the <b>⋮</b> menu, then <b>Install app</b> or <b>Add to Home screen</b>.</span>}
        <div className="install-actions">
          {mode === "prompt" && <button type="button" className="small" onClick={install}><Icon name="download" />Install app</button>}
          <button type="button" className="small ghost" onClick={hide}>Not now</button>
        </div>
      </div>
    </div>
  );
}

function ShareGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3v12M8 7l4-4 4 4M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" />
    </svg>
  );
}
