// Any other /iclock path a machine calls (some firmware uses extra endpoints such as
// /iclock/ping or /iclock/registry). Logged so the Setup page shows the machine is
// reaching the server, and answered "OK" so the firmware carries on.
import { logDeviceHit, text } from "@/lib/server/device-service";

export const dynamic = "force-dynamic";

function handle(req: Request) {
  logDeviceHit(req, "OK (other path)");
  return text("OK");
}

export const GET = handle;
export const POST = handle;
