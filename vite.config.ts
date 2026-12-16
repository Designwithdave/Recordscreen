import path from "path";
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from "fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { tempoVitePlugin } from "tempo-sdk";

// MediaPipe's background-blur model (wasm, tflite, graph). Served with the
// app instead of from a CDN, so blur works offline and from file:// in the
// packaged app. useWebcamSegmentation loads them from this folder.
const SELFIE_SEGMENTATION_DIR = path.resolve(__dirname, "node_modules/@mediapipe/selfie_segmentation");
const SELFIE_SEGMENTATION_URL = "mediapipe/selfie_segmentation";
const selfieSegmentationFiles = () =>
  existsSync(SELFIE_SEGMENTATION_DIR)
    ? readdirSync(SELFIE_SEGMENTATION_DIR).filter((name) =>
        /^selfie_segmentation(_landscape)?\.(tflite|binarypb)$|^selfie_segmentation_solution_(simd_)?wasm_bin\.(js|wasm|data)$/.test(name)
      )
    : [];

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
  worker: {
    // Classic-script workers: the packaged app (file://) starts workers via
    // importScripts() from a blob (see src/lib/createAppWorker.ts), which
    // can't load ES-module workers.
    format: "iife",
  },
  optimizeDeps: {
    // Remove "src/tempobook/**/*" — this directory does not exist and causes a Vite warning.
    entries: ["src/main.tsx", "src/tempo-main.tsx"],
    exclude: ["@ffmpeg/ffmpeg", "@ffmpeg/util", "@ffmpeg/core-mt", "ffmpeg-static"],
    // Only the captions worker imports this, and Vite doesn't scan workers up
    // front. Without it, the first "Generate captions" makes Vite optimize
    // the library mid-request and reload, which kills the worker before it
    // starts ("Speech recognition worker crashed").
    include: ["@huggingface/transformers"],
  },
  plugins: [
    {
      name: "selfie-segmentation-assets",
      configureServer(server) {
        const files = new Set(selfieSegmentationFiles());
        const contentTypes: Record<string, string> = { ".wasm": "application/wasm", ".js": "text/javascript" };
        server.middlewares.use(`/${SELFIE_SEGMENTATION_URL}`, (request, response, next) => {
          const name = path.basename((request.url ?? "").split("?")[0]);
          if (!files.has(name)) {
            next();
            return;
          }
          const filePath = path.join(SELFIE_SEGMENTATION_DIR, name);
          response.setHeader("Content-Type", contentTypes[path.extname(name)] ?? "application/octet-stream");
          response.setHeader("Content-Length", statSync(filePath).size);
          createReadStream(filePath).pipe(response);
        });
      },
      generateBundle() {
        for (const name of selfieSegmentationFiles()) {
          this.emitFile({
            type: "asset",
            fileName: `${SELFIE_SEGMENTATION_URL}/${name}`,
            source: readFileSync(path.join(SELFIE_SEGMENTATION_DIR, name)),
          });
        }
      },
    },
    {
      name: "serve-editor-demo-assets",
      apply: "serve",
      configureServer(server) {
        const demoRoot = path.resolve(__dirname, "dev-samples");
        const contentTypes: Record<string, string> = {
          ".json": "application/json",
          ".jpg": "image/jpeg",
          ".mp4": "video/mp4",
        };
        server.middlewares.use("/dev-samples", (request, response, next) => {
          const requestedName = path.basename((request.url ?? "").split("?")[0]);
          if (!/^(editor-sample(?:-thumbnail|-waveform)?\.(?:mp4|jpg|json))$/.test(requestedName)) {
            next();
            return;
          }

          const filePath = path.resolve(demoRoot, requestedName);
          if (!filePath.startsWith(`${demoRoot}${path.sep}`) || !existsSync(filePath)) {
            response.statusCode = 404;
            response.end("Development sample not found");
            return;
          }

          response.setHeader("Content-Type", contentTypes[path.extname(filePath)] ?? "application/octet-stream");
          response.setHeader("Content-Length", statSync(filePath).size);
          createReadStream(filePath).pipe(response);
        });
      },
    },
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
