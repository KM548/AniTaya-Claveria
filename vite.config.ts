import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import networkConfig from "./network.config.json";

export default defineConfig({
  base: process.env.GITHUB_ACTIONS === "true" ? "/AniTaya-Claveria/" : "/",
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("/node_modules/recharts/") || id.includes("/node_modules/d3-") ||
              id.includes("/node_modules/victory-vendor/")) return "charts";
          if (id.includes("/node_modules/leaflet/") || id.includes("/node_modules/react-leaflet/")) return "maps";
          if (id.includes("/node_modules/react/") || id.includes("/node_modules/react-dom/") ||
              id.includes("/node_modules/scheduler/")) return "react-vendor";
          return undefined;
        },
      },
    },
  },
  server: {
    host: networkConfig.client.host,
    port: networkConfig.client.port,
    watch: {
      ignored: ["**/public/downloads/**"],
    },
    proxy: {
      "/api": `http://${networkConfig.api.proxyHost}:${networkConfig.api.port}`,
    },
  },
});
