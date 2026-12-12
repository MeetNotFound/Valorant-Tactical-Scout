import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    port: 5173,
    // Vite rejects requests whose Host header it does not recognise (a
    // 403 "Blocked request ... not allowed"). Localhost is always fine,
    // but a shared link - cloudflared tunnel, LAN IP, deployed host -
    // arrives with a foreign host and would be blocked. The dev server is
    // only published on localhost by compose, so allowing any host here
    // does not widen the local surface; it just stops Vite from being the
    // thing that breaks a demo link.
    allowedHosts: true,
    proxy: {
      // Must be the compose service name: inside the frontend container
      // "localhost" is the container itself, so proxying there returned the
      // dev server's own index.html (and a 500) for every /api call.
      "/api": "http://backend:8000",
    },
  },
  build: {
    outDir: "dist",
    // three.js is a single monolithic vendor: 597 kB of the 913 kB bundle and
    // not further splittable without forking it, so it gets its own chunk and
    // the limit is raised to match. What this buys is cache isolation - an app
    // edit now re-downloads only the 174 kB app chunk instead of the whole 3D
    // engine, and a three upgrade doesn't invalidate app code. The limit is set
    // from the measured vendor size, not rounded up to silence the warning: if
    // the app chunk ever crosses it, that is real and will surface.
    chunkSizeWarningLimit: 620,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes("node_modules/three")) return "three";
          if (
            id.includes("node_modules/react") ||
            id.includes("node_modules/scheduler")
          )
            return "react";
        },
      },
    },
  },
});