import { defineConfig } from "vite";

export default defineConfig({
  worker: { format: "es" },
  server: { port: 5173, strictPort: true },
  build: { target: "es2022", rollupOptions: { input: { main: "index.html", tools: "tools.html", sim: "sim.html" } } },
});
