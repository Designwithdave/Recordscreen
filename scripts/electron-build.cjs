/**
 * electron-build.cjs
 *
 * Production build script for Electron main + preload.
 * Compiles TypeScript files to CommonJS JS with .js extension
 * (electron-builder requires .js, not .cjs, for the main entry point).
 *
 * Output:
 *   dist-electron/main.js
 *   dist-electron/preload.js
 *
 * Usage:
 *   node scripts/electron-build.cjs
 */

const { build } = require('esbuild');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'dist-electron');

/**
 * Runtime modules that must ship as real files rather than be bundled.
 *
 * `uiohook-napi` is a native addon, and `globalInput.ts` deliberately loads it
 * through an *indirect* `require` so esbuild cannot resolve it — that indirection
 * is what lets the app fall back to Electron's own APIs when the module is
 * missing instead of failing the build. The cost is that nothing puts the module
 * on disk at runtime.
 *
 * It cannot come from the root `node_modules` either: electron-builder's
 * `build.files` in package.json negates the whole `node_modules` tree, and that
 * negation also strips production dependencies from the packaged app. (Include
 * patterns do not rescue it — `getNodeModuleFileMatcher` in app-builder-lib only
 * carries negations over to the node_modules copy step.)
 *
 * And it cannot sit anywhere under the app dir either. app-builder-lib injects a
 * `!` + `**` + `/node_modules` negation into `files` unconditionally
 * (fileMatcher.js), and that pattern matches a `node_modules` segment at *any*
 * depth — so the directory is pruned before the walker ever descends into it. A
 * vendored `dist-electron/node_modules/` therefore never reaches the artifact at
 * all, and `asarUnpack` cannot rescue it, because unpacking only reroutes files
 * that already survived the `files` filter.
 *
 * Two hard constraints follow:
 *   1. A native `.node` cannot be dlopen'd from inside an asar, so the module
 *      must ship outside the archive.
 *   2. `uiohook-napi` requires `node-gyp-build` as a *bare* specifier, so it
 *      must keep living under a real `node_modules` directory for Node's
 *      resolution algorithm to find it.
 *
 * Both are satisfied by `dist-electron/vendor/node_modules/`, which `files`
 * explicitly excludes, and which `scripts/electron-package.cjs` copies to
 * `resources/vendor/` next to ffmpeg. `globalInput.ts` resolves the module from
 * that location and falls back to a bare `require`, so dev and packaged runs
 * share one code path.
 *
 * `node-gyp-build` is vendored for the reason in (2): uiohook-napi's entry point
 * is a thin `require('node-gyp-build')`, so copying only the parent package
 * would resolve to a broken install.
 */
const VENDORED_RUNTIME_MODULES = ['uiohook-napi', 'node-gyp-build', '@screen-capture/node'];
if (process.platform === 'win32') {
  const captureArch = {
    x64: 'x64',
    ia32: 'ia32',
    arm64: 'arm64',
  }[process.arch];
  if (captureArch) {
    VENDORED_RUNTIME_MODULES.push(`@screen-capture/node-win32-${captureArch}-msvc`);
  }
}

const VENDOR_DIR = path.join(OUT_DIR, 'vendor');

/**
 * Copy the native input modules into dist-electron/vendor/node_modules.
 *
 * Best-effort by design: the whole point of the dual-layer input architecture is
 * that a missing native module is a supported state, not an error. If it is not
 * installed, this logs and returns so the build still succeeds and the app ships
 * on the Electron fallback path.
 */
function vendorRuntimeModules() {
  const targetRoot = path.join(VENDOR_DIR, 'node_modules');
  let copied = 0;

  for (const name of VENDORED_RUNTIME_MODULES) {
    const src = path.join(ROOT, 'node_modules', name);
    if (!fs.existsSync(src)) {
      console.log(
        `[electron-build] ⚠ ${name} not installed — global input will use the Electron fallback path.`
      );
      continue;
    }

    const dest = path.join(targetRoot, name);
    try {
      fs.rmSync(dest, { recursive: true, force: true });
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.cpSync(src, dest, { recursive: true });
      copied += 1;
      console.log(`[electron-build] 📦 vendored ${name} → dist-electron/vendor/node_modules/${name}`);
    } catch (err) {
      // Non-fatal for the same reason as the missing-module case above.
      console.warn(`[electron-build] ⚠ failed to vendor ${name}: ${err.message}`);
    }
  }

  return copied;
}

/**
 * Remove the dev build's byproducts from the production output directory.
 *
 * `scripts/electron-dev.cjs` emits `main.cjs` / `preload.cjs` (+ maps) into this
 * same directory. Nothing deletes them, so a `files` glob that covers all of
 * `dist-electron` ships both builds inside the asar — and `main.ts` picks its
 * preload by probing for whichever file exists, so the stale `.cjs` is not merely
 * dead weight: it makes the packaged entry point ambiguous.
 */
function cleanDevArtifacts() {
  const stale = fs
    .readdirSync(OUT_DIR)
    .filter((entry) => entry.endsWith('.cjs') || entry.endsWith('.cjs.map'));

  for (const entry of stale) {
    fs.rmSync(path.join(OUT_DIR, entry), { force: true });
  }

  return stale;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  console.log('[electron-build] Compiling main + preload for production...');

  await build({
    entryPoints: [
      path.join(ROOT, 'electron/main.ts'),
      path.join(ROOT, 'electron/preload.ts'),
    ],
    bundle: true,
    platform: 'node',
    target: 'node18',
    external: ['electron'],
    outdir: OUT_DIR,
    sourcemap: false,
    format: 'cjs',
    // Production: use .js extension (required by electron-builder)
    outExtension: { '.js': '.js' },
    minify: false,          // keep readable
    // `console` is deliberately NOT dropped.
    //
    // It used to be, which stripped every diagnostic from the shipped main
    // process — including the throw that silently killed the cursor telemetry
    // loop, leaving a frozen cursor with no trace. Diagnostics now go through
    // electron/services/logger.ts, which writes a size-capped file regardless of
    // level and keeps the console quiet unless SCREENREC_LOG_LEVEL says
    // otherwise. Only debugger statements are removed.
    drop: ['debugger'],
    define: {
      'process.env.NODE_ENV': '"production"',
    },
    tsconfig: path.join(ROOT, 'electron/tsconfig.json'),
  });

  const vendored = vendorRuntimeModules();
  const removed = cleanDevArtifacts();

  // Ensure dist-electron is treated as CommonJS (root package.json has "type": "module")
  fs.writeFileSync(
    path.join(OUT_DIR, 'package.json'),
    JSON.stringify({ type: 'commonjs' }, null, 2)
  );

  console.log('[electron-build] ✅ dist-electron/main.js');
  console.log('[electron-build] ✅ dist-electron/preload.js');
  if (removed.length > 0) {
    console.log(`[electron-build] 🧹 removed ${removed.length} stale dev artifact(s): ${removed.join(', ')}`);
  }
  console.log(
    vendored > 0
      ? `[electron-build] ✅ ${vendored} native module(s) vendored — uIOhook path available.`
      : '[electron-build] ℹ no native modules vendored — Electron fallback path only.'
  );
  console.log('[electron-build] Production electron files ready.');
}

main().catch((err) => {
  console.error('[electron-build] ❌ Build failed:', err);
  process.exit(1);
});
