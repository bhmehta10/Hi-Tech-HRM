"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { recordPhonePunch, type PhonePunchResult } from "@/lib/server/location-punch";

const Pos = z.object({
  latitude: z.number().finite(),
  longitude: z.number().finite(),
  accuracyM: z.number().finite().min(0),
});

/** Called by the Punch button with the phone's position; the time is taken on the server. */
export async function phonePunch(input: unknown): Promise<PhonePunchResult> {
  const user = await requireUser();
  const pos = Pos.safeParse(input);
  if (!pos.success) return { ok: false, reason: "bad-position" };
  const r = await recordPhonePunch(user.id, pos.data);
  if (r.ok) {
    revalidatePath("/");
    revalidatePath("/attendance");
  }
  return r;
}
