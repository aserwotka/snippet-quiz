import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // Windows paths that differ only in letter case would otherwise bundle React twice.
  resolve: { dedupe: ["react", "react-dom"] },
  server: { port: 5174 },
  preview: { port: 5174, strictPort: true },
});
