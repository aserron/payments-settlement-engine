import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "/audit/",
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api/merchants": {
        target: "http://localhost:8081",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/merchants/, ""),
      },
      "/api/fx": {
        target: "http://localhost:8082",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/fx/, ""),
      },
      "/api/audit": {
        target: "http://localhost:8084",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/audit/, ""),
      },
      "/api/settlement": {
        target: "http://localhost:8083",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/settlement/, ""),
      },
      "/api/sim": {
        target: "http://localhost:8085",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/sim/, ""),
      },
    },
  },
});
