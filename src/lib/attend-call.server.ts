import type { ScreenState, AppEnvironment } from "@/modules/shared/types";

/** Update the exact call, never the table's next call; commit before lighting. */
export async function attendExactCall(callId: string, environment: AppEnvironment, userId: string | null) {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { data: call, error: readError } = await db.from("calls").select("id,status,called_at")
    .eq("id", callId).eq("environment", environment).maybeSingle();
  if (readError || !call) throw new Error("Call unavailable");
  if (call.status !== "pending") return { ok: true, changed: false, lightWarning: false };
  const { data: settings, error: settingsError } = await db.from("app_settings").select("new_call_rule")
    .eq("id", "global").single();
  if (settingsError) throw new Error("Settings unavailable");
  const cooldown = settings?.new_call_rule === "after_10s" ? 10 : settings?.new_call_rule === "after_30s" ? 30 : 0;
  const now = Date.now();
  const { data: updated, error } = await db.from("calls").update({
    status: "attended", attended_at: new Date(now).toISOString(), attended_by: userId,
    duration_seconds: Math.max(0, Math.round((now - Date.parse(call.called_at)) / 1000)),
    cooldown_until: new Date(now + cooldown * 1000).toISOString(),
  }).eq("id", callId).eq("environment", environment).eq("status", "pending").select("id");
  if (error) throw new Error("Unable to attend call");
  if (!updated?.length) return { ok: true, changed: false, lightWarning: false };
  let lightWarning = false;
  if (environment === "production") {
    try {
      const { reconcileSharedLight } = await import("./shared-light.server");
      const result = await reconcileSharedLight("screen_attended");
      lightWarning = result.status === "partial" || result.status === "error";
    } catch { lightWarning = true; }
  }
  return { ok: true, changed: true, lightWarning };
}

/** screen_state authenticates the device and restricts its visible calls. */
export async function attendPairedCall(data: { screenId: string; token: string; callId: string }) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: raw, error } = await supabaseAdmin.rpc("screen_state", {
    p_screen_id: data.screenId, p_device_token: data.token,
  });
  const state = raw as unknown as ScreenState | null;
  if (error || !state?.ok || !state.calls.some(call => call.id === data.callId)) throw new Error("Unauthorized");
  return attendExactCall(data.callId, state.screen.environment, null);
}
