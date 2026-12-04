import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The SEP-12 server (services/sep12-kyc-server) serves the API and, with
// WEB_DIR, this app. In development, Vite proxies the API to it.
const api = process.env.KYC_SERVER ?? "http://localhost:8642";

export default defineConfig({
  plugins: [react()],
  define: { global: "globalThis" },
  // The Stellar SDK is most of the bundle; one chunk is fine for a demo.
  build: { chunkSizeWarningLimit: 1200 },
  server: {
    port: 5173,
    fs: { allow: ["../.."] },
    proxy: Object.fromEntries(
      ["/auth", "/customer", "/admin", "/identity", "/.well-known"].map((p) => [p, api]),
    ),
  },
});
