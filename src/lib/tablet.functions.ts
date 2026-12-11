import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const auth = z.object({
  screenId: z.string().uuid(),
  token: z.string().min(16).max(200),
  table: z.number().int().min(100).max(900),
});

export const getTabletSetup = createServerFn({ method: "POST" })
  .inputValidator(auth)
  .handler(async ({ data }) => {
    const { tabletSetup } = await import("./tablet.server");
    return tabletSetup(data);
  });

export const sendTabletLights = createServerFn({ method: "POST" })
  .inputValidator(auth.extend({ effect: z.enum(["scene", "fire", "red"]) }))
  .handler(async ({ data }) => {
    const { tabletLights } = await import("./tablet.server");
    return tabletLights(data);
  });

export const sendTabletPress = createServerFn({ method: "POST" })
  .inputValidator(auth.extend({ kind: z.enum(["call", "attend"]), key: z.string().uuid() }))
  .handler(async ({ data }) => {
    const { tabletPress } = await import("./tablet.server");
    return tabletPress(data);
  });
