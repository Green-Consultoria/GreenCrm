import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const api = process.env.GREEN_API_URL ?? "http://127.0.0.1:3000";

export default defineConfig({
  plugins: [react()],
  build: { outDir: "../../dist/web", emptyOutDir: true },
  server: { port: 5173, proxy: { "/api": api, "/health": api, "/green_meta_leads/webhook": api } },
});
