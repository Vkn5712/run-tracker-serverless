import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // Local development: the API's dev server, so the browser sees one origin.
  server: { proxy: { "/api": "http://localhost:3001" }, fs: { allow: [".."] } },
});
