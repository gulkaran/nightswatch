import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { type Plugin, defineConfig } from "vite";

const EXCALIDRAW_FONTS = fileURLToPath(
  new URL("./node_modules/@excalidraw/excalidraw/dist/prod/fonts", import.meta.url),
);
const EXCALIDRAW_FONTS_BASE = "assets/excalidraw/fonts";

/** Skips Xiaolai, 12 MB of Chinese, Japanese, and Korean glyphs. Excalidraw gets those online. */
const isServedFont = (name: string) => name.endsWith(".woff2") && !name.startsWith("Xiaolai");

/**
 * Serves Excalidraw's fonts from this app. Without this it downloads them from a public CDN, so
 * drawings would lose their fonts offline. `PrepDiagramNode` points Excalidraw at the same path.
 */
function excalidrawFonts(): Plugin {
  return {
    name: "excalidraw-fonts",
    configureServer(server) {
      server.middlewares.use(`/${EXCALIDRAW_FONTS_BASE}`, (request, response, next) => {
        const name = decodeURIComponent((request.url ?? "").split("?")[0] ?? "");
        const file = path.join(EXCALIDRAW_FONTS, name);
        if (
          !file.startsWith(EXCALIDRAW_FONTS + path.sep) ||
          !isServedFont(path.relative(EXCALIDRAW_FONTS, file))
        ) {
          return next();
        }
        response.setHeader("Content-Type", "font/woff2");
        fs.createReadStream(file).on("error", next).pipe(response);
      });
    },
    generateBundle() {
      for (const name of fs.readdirSync(EXCALIDRAW_FONTS, { recursive: true, encoding: "utf8" })) {
        if (!isServedFont(name)) continue;
        this.emitFile({
          type: "asset",
          fileName: `${EXCALIDRAW_FONTS_BASE}/${name.split(path.sep).join("/")}`,
          source: fs.readFileSync(path.join(EXCALIDRAW_FONTS, name)),
        });
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), excalidrawFonts()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    host: true,
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3000",
        changeOrigin: false,
        ws: false,
        configure: (proxy) => {
          proxy.on("proxyReq", (proxyReq) => {
            if (proxyReq.path.startsWith("/api/events")) {
              proxyReq.setHeader("Cache-Control", "no-cache");
              proxyReq.setHeader("Connection", "keep-alive");
            }
          });
        },
      },
    },
  },
});
