import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("./web/", import.meta.url));

// Two pages. index.html is the checker and needs no server, so `dist/index.html`
// plus its assets can be hosted as static files on their own.
export default defineConfig({
  root: web,
  plugins: [react()],
  build: {
    outDir: fileURLToPath(new URL("./dist/", import.meta.url)),
    emptyOutDir: true,
    rollupOptions: { input: { index: web + "index.html", spec: web + "spec.html" } },
  },
  server: { proxy: { "/api": "http://localhost:3000" } },
});
