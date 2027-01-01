import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "/audit/",
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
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
    },
  },
});
