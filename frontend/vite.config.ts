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
    proxy: {
      // Must be the compose service name: inside the frontend container
      // "localhost" is the container itself, so proxying there returned the
      // dev server's own index.html (and a 500) for every /api call.
      "/api": "http://backend:8000",
    },
  },
  build: {
    outDir: "dist",
  },
});