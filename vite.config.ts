import path from "path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// https://vitejs.dev/config/
export default defineConfig({
  // Always use relative base so assets load correctly via file:// in Electron production builds
  base: "./",
  build: {
    // Drop all console.* calls in the production renderer bundle.
    // The Electron main process is built separately via esbuild (scripts/electron-build.cjs).
    minify: "esbuild",
    target: "esnext",
  },
  optimizeDeps: {
    // Remove "src/tempobook/**/*" — this directory does not exist and causes a Vite warning.
    entries: ["src/main.tsx"],
    exclude: ["@ffmpeg/ffmpeg", "@ffmpeg/util", "@ffmpeg/core-mt", "ffmpeg-static"],
  },
  plugins: [
    react(),
    // Add COOP/COEP headers required for SharedArrayBuffer (FFmpeg.wasm)
    {
      name: "configure-response-headers",
      configureServer(server) {
        server.middlewares.use((_req, res, next) => {
          res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
          res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
          next();
        });
      },
    },
    // Drop console.* in production using the Vite plugin API
    {
      name: "drop-console-production",
      apply: "build",
      config() {
        return {
          esbuild: {
            drop: ["console", "debugger"],
          },
        };
      },
    },
  ],
  resolve: {
    preserveSymlinks: true,
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    // @ts-ignore
    allowedHosts: process.env.TEMPO === "true" ? true : undefined,
    host: process.env.TEMPO === "true" ? "0.0.0.0" : undefined,
  },
});
