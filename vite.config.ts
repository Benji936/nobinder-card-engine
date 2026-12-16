import { defineConfig } from "vite";

export default defineConfig({
  worker: { format: "es" },
  // worktrees of side sessions live in .claude/worktrees (with node_modules/vendor junctions): watching them stalls the server
  server: { port: 5173, strictPort: true, watch: { ignored: (p: string) => /[\\/]\.claude[\\/]/.test(p) } },
  optimizeDeps: { entries: ["index.html", "tools.html", "sim.html"] },
  build: { target: "es2022", rollupOptions: { input: { main: "index.html", tools: "tools.html", sim: "sim.html" } } },
});
