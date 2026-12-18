import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const web = here("./web/");

// Two builds from the same pages.
// The default build serves every page from our own server (dist/): the
// checker, the supplier spec form, and the signed-in screens.
// `--mode checker` builds the checker alone into dist-checker/, with the host
// files in web/static-checker/ (security headers, robots.txt, a 404 page). It
// has no server calls, so any static host can serve that folder as it is.
export default defineConfig(({ mode }) => {
  const checkerOnly = mode === "checker";
  return {
    root: web,
    plugins: [react()],
    publicDir: checkerOnly ? here("./web/static-checker/") : false,
    build: {
      outDir: here(checkerOnly ? "./dist-checker/" : "./dist/"),
      emptyOutDir: true,
      rollupOptions: {
        input: checkerOnly ? { index: web + "index.html" } : { index: web + "index.html", spec: web + "spec.html", app: web + "app.html" },
      },
    },
    // The checker links to sign-up only when the app is behind it.
    define: checkerOnly ? {} : { "import.meta.env.VITE_SIGNUP_URL": JSON.stringify(process.env.VITE_SIGNUP_URL ?? "/start") },
    server: { proxy: { "/api": "http://localhost:3000" } },
  };
});
