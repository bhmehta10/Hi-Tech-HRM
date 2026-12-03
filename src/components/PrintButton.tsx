"use client";
import { Icon } from "./Icon";

/** Opens the browser's print window, where "Save as PDF" downloads the slip. */
export function PrintButton({ label = "Download PDF" }: { label?: string }) {
  return <button type="button" onClick={() => window.print()}><Icon name="download" />{label}</button>;
}
