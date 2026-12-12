"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Registers the service worker (so the portal can be installed as an app) and,
 *  when the app comes back to the screen after a while, reloads the page data so
 *  punches and approvals are never stale. Renders nothing. */
export function AppRuntime() {
  const router = useRouter();
  useEffect(() => {
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
    let hiddenAt = 0;
    const onVis = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > 30_000) router.refresh();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [router]);
  return null;
}
