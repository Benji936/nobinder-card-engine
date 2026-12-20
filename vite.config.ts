import { defineConfig } from "vite";
import { execSync } from "node:child_process";

// The commit the "Source" link points to (src/source-link.ts).
const commit = (() => { try { return execSync("git rev-parse HEAD").toString().trim(); } catch { return "master"; } })();

export default defineConfig({
  define: { __COMMIT__: JSON.stringify(commit) },
  worker: { format: "es" },
  // worktrees of side sessions live in .claude/worktrees (with node_modules/vendor junctions): watching them stalls the server
  server: { port: 5173, strictPort: true, watch: { ignored: (p: string) => /[\\/]\.claude[\\/]/.test(p) } },
  optimizeDeps: { entries: ["index.html", "tools.html", "sim.html", "embed.html"] },
  build: { target: "es2022", rollupOptions: { input: { main: "index.html", tools: "tools.html", sim: "sim.html", embed: "embed.html" } } },
});
