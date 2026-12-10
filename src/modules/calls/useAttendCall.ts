import { useRef } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { attendScreenCall, attendTeamCall } from "@/lib/attend-call.functions";
import { useI18n } from "@/i18n";
import type { Call } from "@/modules/shared/types";
import type { DeviceSession } from "@/modules/screens/api";

export function useAttendCall(session?: DeviceSession, reload?: () => Promise<void>) {
  const { t } = useI18n();
  const screenAttend = useServerFn(attendScreenCall);
  const teamAttend = useServerFn(attendTeamCall);
  const inFlight = useRef(false);
  const mutation = useMutation({
    mutationFn: (call: Call) => session
      ? screenAttend({ data: { screenId: session.screenId, token: session.token, callId: call.id } })
      : teamAttend({ data: { callId: call.id, environment: call.environment } }),
    onSuccess: async (result) => {
      if (result.lightWarning) toast.warning(t("live.lightWarning"));
      await reload?.();
    },
    onError: () => { toast.error(t("live.attendError")); },
    onSettled: () => { inFlight.current = false; },
  });
  return {
    busyCallId: mutation.isPending ? mutation.variables.id : null,
    attend: (call: Call) => {
      if (call.status !== "pending" || inFlight.current) return;
      inFlight.current = true;
      mutation.mutate(call);
    },
  };
}
