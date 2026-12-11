/**
 * Server-only Tuya Cloud adapter.
 *
 * Only the shared waiter-area bulb ("Server") is controlled from here. Table
 * bulbs (e.g. 701) keep their own Smart Life automation and are never touched.
 *
 * Credentials live in server secrets (TUYA_CLIENT_ID / TUYA_CLIENT_SECRET) and
 * never reach the browser.
 */
import { createHash, createHmac } from "crypto";
import {
  STATE_CODES,
  restoreCommands,
  type GroupLightState,
  type LightStatusEntry,
} from "@/modules/tablet/light-state";

const REGION_BASE: Record<string, string> = {
  us: "https://openapi.tuyaus.com",
  eu: "https://openapi.tuyaeu.com",
  cn: "https://openapi.tuyacn.com",
  ind: "https://openapi.tuyain.com",
};

function baseUrl(): string {
  const region = (process.env["TUYA_REGION"] ?? "us").toLowerCase();
  return REGION_BASE[region] ?? "https://openapi.tuyaus.com";
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

let cachedToken: { value: string; expiresAt: number } | null = null;

async function tuyaRequest<T>(
  method: "GET" | "POST",
  path: string,
  body: unknown,
  token: string | null,
): Promise<{ success: boolean; result?: T; msg?: string; code?: number }> {
  const id = process.env["TUYA_CLIENT_ID"];
  const secret = process.env["TUYA_CLIENT_SECRET"];
  if (!id || !secret) throw new Error("tuya_credentials_missing");

  const t = Date.now().toString();
  const bodyStr = body ? JSON.stringify(body) : "";
  const stringToSign = `${method}\n${sha256(bodyStr)}\n\n${path}`;
  const sign = createHmac("sha256", secret)
    .update(id + (token ?? "") + t + stringToSign)
    .digest("hex")
    .toUpperCase();

  const res = await fetch(baseUrl() + path, {
    method,
    headers: {
      client_id: id,
      sign,
      t,
      sign_method: "HMAC-SHA256",
      "Content-Type": "application/json",
      ...(token ? { access_token: token } : {}),
    },
    ...(body ? { body: bodyStr } : {}),
  });
  if (!res.ok) {
    const errorBody = await res.text();
    console.error(`Tuya request failed [${res.status}]: ${errorBody}`);
    throw new Error(`tuya_http_failed [${res.status}]: ${errorBody}`);
  }
  return (await res.json()) as { success: boolean; result?: T; msg?: string; code?: number };
}

async function getToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;
  const res = await tuyaRequest<{ access_token: string; expire_time: number }>(
    "GET",
    "/v1.0/token?grant_type=1",
    null,
    null,
  );
  if (!res.success || !res.result) throw new Error(`tuya_token_failed: ${res.msg ?? "unknown"}`);
  cachedToken = {
    value: res.result.access_token,
    expiresAt: Date.now() + res.result.expire_time * 1000,
  };
  return cachedToken.value;
}

export interface TuyaDeviceInfo {
  id: string;
  name: string;
  online: boolean;
  category: string;
  product_name?: string;
}

/** Reads the device so we can confirm it is linked to the Tuya project before sending commands. */
export async function getDevice(deviceId: string): Promise<TuyaDeviceInfo | null> {
  const token = await getToken();
  const res = await tuyaRequest<TuyaDeviceInfo>("GET", `/v1.0/devices/${deviceId}`, null, token);
  return res.success && res.result ? res.result : null;
}

/** Finds light bulbs in the Tuya project whose name matches exactly (case-insensitive). */
export async function findLightsByName(name: string): Promise<{ id: string; name: string }[]> {
  const token = await getToken();
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  const wanted = norm(name);
  const LIGHT_CATEGORIES = new Set(["dj", "dd", "fwd", "xdd", "dc"]);
  const found: { id: string; name: string }[] = [];
  let lastId = "";
  for (let page = 0; page < 20; page++) {
    const path = `/v2.0/cloud/thing/device?page_size=20${lastId ? `&last_id=${lastId}` : ""}`;
    const res = await tuyaRequest<
      { id: string; name: string; customName?: string; category: string }[]
    >("GET", path, null, token);
    const rows = res.success && Array.isArray(res.result) ? res.result : [];
    // `customName` is the name given in Smart Life; `name` is the factory name.
    for (const d of rows) {
      const shown = (d.customName || d.name || "").trim();
      if (LIGHT_CATEGORIES.has(d.category) && norm(shown) === wanted)
        found.push({ id: d.id, name: shown });
    }
    if (rows.length < 20) break;
    const lastRow = rows[rows.length - 1];
    if (!lastRow) break;
    lastId = lastRow.id;
  }
  return found;
}

export async function getDeviceFunctionCodes(deviceId: string): Promise<string[]> {
  const token = await getToken();
  const res = await tuyaRequest<{ functions: { code: string }[] }>(
    "GET",
    `/v1.0/devices/${deviceId}/functions`,
    null,
    token,
  );
  return res.success && res.result ? res.result.functions.map((f) => f.code) : [];
}

async function sendCommands(deviceId: string, commands: { code: string; value: unknown }[]) {
  const token = await getToken();
  const res = await tuyaRequest<boolean>(
    "POST",
    `/v1.0/devices/${deviceId}/commands`,
    { commands },
    token,
  );
  if (!res.success)
    throw new Error(`tuya_command_failed: ${res.code ?? "unknown"} ${res.msg ?? "unknown"}`);
}

/** Colour codes differ per product; pick the ones this bulb actually exposes. */
function pickCodes(available: string[]) {
  const has = (c: string) => available.includes(c);
  return {
    workMode: has("work_mode") ? "work_mode" : null,
    colour: has("colour_data_v2") ? "colour_data_v2" : has("colour_data") ? "colour_data" : null,
    bright: has("bright_value_v2")
      ? "bright_value_v2"
      : has("bright_value")
        ? "bright_value"
        : null,
    switchLed: has("switch_led") ? "switch_led" : null,
  };
}

/**
 * Puts a table's light group into scene mode (the SHOW/HAPPY effect).
 * Tuya has no cloud command endpoint for groups, so the command goes to the
 * group's virtual device (dev_id), which fans it out to every bulb.
 */
async function groupMembers(groupId: string, token: string): Promise<string[]> {
  const members = await tuyaRequest<{ data_list?: { dev_id: string }[] }>(
    "GET",
    `/v2.0/cloud/thing/group/${groupId}/devices?page_no=1&page_size=50`,
    null,
    token,
  );
  const devIds = (members.result?.data_list ?? []).map((d) => d.dev_id).filter(Boolean);
  if (!members.success || devIds.length === 0) {
    throw new Error(`tuya_group_not_found: ${members.msg ?? "unknown"}`);
  }
  return devIds;
}

/** One command list per bulb; throws naming every bulb that did not accept it. */
async function sendToDevices(
  token: string,
  jobs: { devId: string; commands: { code: string; value: unknown }[] }[],
): Promise<void> {
  const results = await Promise.allSettled(
    jobs.map((j) =>
      tuyaRequest<boolean>(
        "POST",
        `/v1.0/devices/${j.devId}/commands`,
        { commands: j.commands },
        token,
      ),
    ),
  );
  const failed = results
    .map((r, i) => {
      if (r.status === "fulfilled" && r.value.success) return null;
      const reason =
        r.status === "rejected"
          ? r.reason instanceof Error
            ? r.reason.message
            : "unknown"
          : r.value.code === 60001001
            ? "quota"
            : `${r.value.code ?? ""} ${r.value.msg ?? "unknown"}`.trim();
      return `${jobs[i]?.devId}=${reason}`;
    })
    .filter(Boolean);
  if (failed.length) {
    throw Object.assign(
      new Error(`tuya_group_command_failed: ${failed.length}/${jobs.length} bulbs [${failed.join(", ")}]`),
      { accepted: jobs.length - failed.length, total: jobs.length },
    );
  }
}

/** Sends the commands to EVERY bulb in the Tuya group (the group's dev_id is only one member). */
async function sendGroupCommands(
  groupId: string,
  commands: { code: string; value: unknown }[],
): Promise<void> {
  const token = await getToken();
  const devIds = await groupMembers(groupId, token);
  await sendToDevices(
    token,
    devIds.map((devId) => ({ devId, commands })),
  );
}

export async function setGroupScene(groupId: string): Promise<void> {
  await sendGroupCommands(groupId, [
    { code: "switch_led", value: true },
    { code: "work_mode", value: "scene" },
  ]);
}

/** Back to the normal white light (same as the HAPPY automation's last step). */
export async function setGroupWhite(groupId: string): Promise<void> {
  await sendGroupCommands(groupId, [
    { code: "switch_led", value: true },
    { code: "work_mode", value: "white" },
  ]);
}

export async function setGroupPower(groupId: string, on: boolean): Promise<void> {
  await sendGroupCommands(
    groupId,
    on
      ? [
          { code: "switch_led", value: true },
          { code: "work_mode", value: "white" },
        ]
      : [{ code: "switch_led", value: false }],
  );
}

export type SharedLightState = "red" | "white";

/**
 * Puts the shared waiter-area bulb in red or white. Never turns it off.
 */
export async function setSharedLight(deviceId: string, state: SharedLightState): Promise<void> {
  const codes = pickCodes(await getDeviceFunctionCodes(deviceId));
  const commands: { code: string; value: unknown }[] = [];
  if (codes.switchLed) commands.push({ code: codes.switchLed, value: true });

  if (state === "red") {
    if (codes.workMode) commands.push({ code: codes.workMode, value: "colour" });
    if (codes.colour) {
      commands.push({
        code: codes.colour,
        value: { h: 0, s: 1000, v: 1000 },
      });
    }
  } else {
    if (codes.workMode) commands.push({ code: codes.workMode, value: "white" });
    if (codes.bright) commands.push({ code: codes.bright, value: 1000 });
  }

  if (commands.length === 0) throw new Error("tuya_no_supported_light_codes");
  await sendCommands(deviceId, commands);
}

/** Read-only: what the SERVER bulb is really showing now, from its reported status. */
export async function getSharedLightActual(
  deviceId: string,
): Promise<SharedLightState | "off" | "unknown"> {
  const token = await getToken();
  const res = await tuyaRequest<{ code: string; value: unknown }[]>(
    "GET",
    `/v1.0/devices/${deviceId}/status`,
    null,
    token,
  );
  if (!res.success || !Array.isArray(res.result)) return "unknown";
  const v = (c: string) => res.result!.find((s) => s.code === c)?.value;
  if (v("switch_led") === false) return "off";
  const mode = v("work_mode");
  if (mode === "white") return "white";
  if (mode === "colour") return "red";
  return "unknown";
}

/**
 * Solid colour on every bulb of a table's group (hue 0 = red). Used by the
 * table tablet; assumes the bulbs expose colour_data_v2 like the SERVER bulbs.
 */
export async function setGroupHsv(
  groupId: string,
  hsv: { h: number; s: number; v: number },
): Promise<void> {
  await sendGroupCommands(groupId, [
    { code: "switch_led", value: true },
    { code: "work_mode", value: "colour" },
    { code: "colour_data_v2", value: hsv },
  ]);
}

export async function setGroupColour(groupId: string, hue: number): Promise<void> {
  await setGroupHsv(groupId, { h: hue, s: 1000, v: 1000 });
}

/** Read-only: what every bulb of the group reports now, so it can be put back later. */
export async function getGroupState(groupId: string): Promise<GroupLightState> {
  const token = await getToken();
  const devIds = await groupMembers(groupId, token);
  const keep = new Set<string>(STATE_CODES);
  const devices = await Promise.all(
    devIds.map(async (id) => {
      const res = await tuyaRequest<LightStatusEntry[]>(
        "GET",
        `/v1.0/devices/${id}/status`,
        null,
        token,
      );
      if (!res.success || !Array.isArray(res.result)) {
        throw new Error(`tuya_status_failed: ${id} ${res.msg ?? "unknown"}`);
      }
      return { id, status: res.result.filter((s) => keep.has(s.code)) };
    }),
  );
  return { devices };
}

/** Sends each bulb its own saved state. Fails when any bulb has nothing to restore or rejects it. */
export async function restoreGroupState(state: GroupLightState): Promise<void> {
  const jobs = state.devices.map((d) => ({ devId: d.id, commands: restoreCommands(d.status) }));
  if (jobs.length === 0 || jobs.some((j) => j.commands.length === 0)) {
    throw new Error("tuya_no_restorable_state");
  }
  await sendToDevices(await getToken(), jobs);
}
