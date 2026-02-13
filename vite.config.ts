import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "0.0.0.0",
    port: 5173,
    proxy: {
      "/api": "http://localhost:4100",
      "/ws": {
        target: "ws://localhost:4100",
        ws: true,
      },
    },
    watch: {
      // Ignore files written by agents and server-side code to prevent HMR reloads
      ignored: ["**/sessions/**", "**/server/**", "**/dist/**", "**/.ignore/**"],
    },
  },
});
