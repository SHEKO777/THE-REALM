// Phase 28.1 browser-QA only dev server. It serves the real web app but proxies
// API/realtime traffic to the isolated QA server (:3003, the_realm_test) so no
// live account or world state is touched. Not used by production builds.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "../apps/web");
const api = process.env.QA_API_ORIGIN ?? "http://localhost:3003";

export default defineConfig({
  root: webRoot,
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": path.resolve(webRoot, "src") },
  },
  server: {
    port: 5174,
    strictPort: true,
    proxy: {
      "/api": api,
      "/socket.io": { target: api, ws: true },
    },
  },
});
