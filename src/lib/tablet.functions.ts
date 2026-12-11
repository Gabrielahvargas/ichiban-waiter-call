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
  .inputValidator(auth.extend({ effect: z.enum(["scene", "fire", "safety"]) }))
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

export const claimTabletTable = createServerFn({ method: "POST" })
  .inputValidator(auth)
  .handler(async ({ data }) => {
    const { tabletClaim } = await import("./tablet.server");
    return tabletClaim(data);
  });

export const releaseTabletTable = createServerFn({ method: "POST" })
  .inputValidator(auth)
  .handler(async ({ data }) => {
    const { tabletRelease } = await import("./tablet.server");
    return tabletRelease(data);
  });

export const saveTabletSafetyColor = createServerFn({ method: "POST" })
  .inputValidator(auth.extend({ color: z.string().regex(/^#[0-9a-f]{6}$/) }))
  .handler(async ({ data }) => {
    const { tabletSafetyColor } = await import("./tablet.server");
    return tabletSafetyColor(data);
  });

export const restoreTabletLights = createServerFn({ method: "POST" })
  .inputValidator(auth)
  .handler(async ({ data }) => {
    const { tabletRelease } = await import("./tablet.server");
    return tabletRelease(data, true);
  });
