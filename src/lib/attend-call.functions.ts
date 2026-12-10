import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const attendScreenCall = createServerFn({ method: "POST" })
  .inputValidator(z.object({ screenId: z.string().uuid(), token: z.string().min(16).max(200), callId: z.string().uuid() }))
  .handler(async ({ data }) => {
    const { attendPairedCall } = await import("./attend-call.server");
    return attendPairedCall(data);
  });

export const attendTeamCall = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ callId: z.string().uuid(), environment: z.enum(["production", "demo"]) }))
  .handler(async ({ data, context }) => {
    const { data: allowed, error } = await context.supabase.rpc("is_team_member", { _user_id: context.userId });
    if (error || !allowed) throw new Error("Unauthorized");
    const { attendExactCall } = await import("./attend-call.server");
    return attendExactCall(data.callId, data.environment, context.userId);
  });
