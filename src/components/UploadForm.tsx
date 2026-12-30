"use client";
import { useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { MAX_FILES, MAX_TOTAL } from "@/lib/domain/onboarding";
import { Icon } from "./Icon";

const MAX_SIDE = 2000;

/** Phone photos are 3-8 MB; 2000 px is still easy to read and about 500 KB. Anything that can't be shrunk is sent as it is. */
async function shrink(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.size < 700_000) return file;
  try {
    const img = await createImageBitmap(file, { imageOrientation: "from-image" });
    const k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.85));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.[^.]*$/, "") + ".jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

function Send({ label, disabled }: { label: string; disabled: boolean }) {
  const { pending } = useFormStatus();
  return <button type="submit" className="small" disabled={disabled || pending}><Icon name="upload" />{pending ? "Sending…" : label}</button>;
}

export function UploadForm({ action, itemId, title, hasExpiry, label = "Upload" }: {
  action: (form: FormData) => Promise<void>; itemId: number; title: string; hasExpiry?: boolean; label?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function picked() {
    const el = input.current;
    if (!el?.files) return;
    setError("");
    if (el.files.length > MAX_FILES) { setError(`Choose up to ${MAX_FILES} files.`); el.value = ""; return; }
    setBusy(true);
    const files = await Promise.all([...el.files].map(shrink));
    if (files.reduce((n, f) => n + f.size, 0) > MAX_TOTAL) {
      setError("That is over 8 MB. Choose a smaller file, or take a photo of it instead."); el.value = "";
    } else {
      const dt = new DataTransfer();
      files.forEach((f) => dt.items.add(f));
      el.files = dt.files;
    }
    setBusy(false);
  }

  return (
    <form action={action} className="upload-form">
      <input type="hidden" name="itemId" value={itemId} />
      <input ref={input} type="file" name="files" multiple required accept="image/jpeg,image/png,application/pdf" onChange={picked} aria-label={`Choose photo or PDF: ${title}`} />
      {hasExpiry && <label>Valid until<input type="date" name="expiresOn" required /></label>}
      <Send label={busy ? "Getting ready…" : label} disabled={busy} />
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
