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

  // Ensure dist-electron is treated as CommonJS (root package.json has "type": "module")
  fs.writeFileSync(
    path.join(OUT_DIR, 'package.json'),
    JSON.stringify({ type: 'commonjs' }, null, 2)
  );

  console.log('[electron-build] ✅ dist-electron/main.js');
  console.log('[electron-build] ✅ dist-electron/preload.js');
  console.log('[electron-build] Production electron files ready.');
}

main().catch((err) => {
  console.error('[electron-build] ❌ Build failed:', err);
  process.exit(1);
});
