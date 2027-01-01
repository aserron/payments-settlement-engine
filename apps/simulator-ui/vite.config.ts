import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "/sim/",
  plugins: [react()],
  server: {
    port: 5174,
    proxy: {
      "/api/sim": {
        target: "http://localhost:8085",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/sim/, ""),
      },
    },
  },
});
