import type { BunPlugin } from "bun";
const stub: BunPlugin = {
  name: "stub-server-fns",
  setup(b) {
    b.onResolve({ filter: /^@\/modules\/music\/admin\.functions$/ }, () => ({ path: "admin-fns", namespace: "stub" }));
    b.onResolve({ filter: /^@tanstack\/react-start$/ }, () => ({ path: "react-start", namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => ({
      loader: "js",
      contents: a.path === "react-start"
        ? "export const useServerFn = (f) => f; export const createServerFn = () => { throw new Error('stub') };"
        : ["getMusicAdmin","createMusicUpload","finalizeMusicUpload","saveMusicRule","deleteMusicRule","deleteMusicTrack","getMusicPreviewUrl"].map(n=>`export const ${n} = () => { throw new Error('server fn not available in harness') };`).join("\n"),
    }));
  },
};
const r = await Bun.build({ entrypoints: ["/tmp/browser/music-h/harness.tsx"], outdir: "/tmp/browser/music-h/dist", plugins: [stub], target: "browser", tsconfig: "/dev-server/tsconfig.json", define: { "process.env.NODE_ENV": '"development"' } } as never);
if (!r.success) { console.log(r.logs); process.exit(1); }
console.log("ok", r.outputs.map((o) => o.path));
