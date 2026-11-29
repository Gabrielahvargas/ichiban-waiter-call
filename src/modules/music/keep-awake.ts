/**
 * Keeps a Bluetooth speaker from going to sleep by playing a constant,
 * practically inaudible low tone through the active audio output. Must be
 * started from a user gesture (browser autoplay rules).
 */
let ctx: AudioContext | null = null;
let osc: OscillatorNode | null = null;

export function keepAwakeOn(): boolean {
  return osc !== null;
}

export async function startKeepAwake(): Promise<boolean> {
  if (osc) return true;
  try {
    ctx ??= new AudioContext();
    await ctx.resume();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 30; // below what small speakers reproduce audibly
    g.gain.value = 0.004; // enough signal for the speaker's auto-sleep detector
    o.connect(g).connect(ctx.destination);
    o.start();
    osc = o;
    return true;
  } catch {
    return false;
  }
}

export function stopKeepAwake(): void {
  try {
    osc?.stop();
  } catch {
    /* ignore */
  }
  osc = null;
}
