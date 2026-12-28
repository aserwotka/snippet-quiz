import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // Windows paths that differ only in letter case would otherwise bundle React twice.
  resolve: { dedupe: ["react", "react-dom"] },
  // During development the signalling service runs separately: `npm run signaling`.
  server: { port: 5173, proxy: { "/ws": { target: "ws://localhost:8787", ws: true } } },
});
