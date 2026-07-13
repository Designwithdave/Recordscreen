import path from "path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { tempoVitePlugin } from "tempo-sdk";

// https://vitejs.dev/config/
export default defineConfig({
  // Always use relative base so assets load correctly via file:// in Electron production builds
  base: "./",
  build: {
    target: "esnext",
    rolldownOptions: {
      checks: {
        pluginTimings: false,
      },
      output: {
        codeSplitting: {
          groups: [
            {
              name: "react-vendor",
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom)[\\/]/,
            },
            {
              name: "ffmpeg",
              test: /[\\/]node_modules[\\/]@ffmpeg[\\/]/,
            },
            {
              name: "motion",
              test: /[\\/]node_modules[\\/](framer-motion|motion-dom|motion-utils)[\\/]/,
            },
            {
              name: "ui-vendor",
              test: /[\\/]node_modules[\\/](lucide-react|@radix-ui)[\\/]/,
            },
          ],
        },
      },
    },
  },
  optimizeDeps: {
    // Remove "src/tempobook/**/*" — this directory does not exist and causes a Vite warning.
    entries: ["src/main.tsx", "src/tempo-main.tsx"],
    exclude: ["@ffmpeg/ffmpeg", "@ffmpeg/util", "@ffmpeg/core-mt", "ffmpeg-static"],
  },
  plugins: [
    tempoVitePlugin({
      include: [
        "**/src/components/RecordscreenProductDesign.tsx",
        "**/src/components/ui/**/*.tsx",
      ],
    }),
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
