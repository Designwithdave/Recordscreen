/**
 * sweezy2screenrec.cjs
 *
 * Converts Sweezy Custom Cursors (https://sweezy-cursors.com) into
 * ScreenRec-compatible .cursorpack files for import via CursorPackManager.
 *
 * Usage:
 *   node scripts/sweezy2screenrec.cjs "<sweezy-cursor-url>"
 *
 * Example:
 *   node scripts/sweezy2screenrec.cjs "https://sweezy-cursors.com/cursor/among-us-yellow-twerk-animated/"
 *
 * Output:
 *   A .cursorpack.json file saved to assets/cursor-packs/ that can be
 *   imported via the Custom Packs section in the app.
 */

const https = require("https");
const http = require("http");
const fs = require("fs");
const path = require("path");

// ── Helpers ──────────────────────────────────────────────────────────────

function fetchUrl(url) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith("https") ? https : http;
    client
      .get(url, { headers: { "User-Agent": "ScreenRec/1.0" } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          return resolve(fetchUrl(res.headers.location));
        }
        if (res.statusCode !== 200) {
          return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
        }
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve(Buffer.concat(chunks)));
      })
      .on("error", reject);
  });
}

function slugify(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

/** Wrap a PNG data URL in an SVG for cursor rendering */
function pngToCursorSvg(dataUrl, width, height, hotspotX, hotspotY) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <image href="${dataUrl}" width="${width}" height="${height}"/>
  <circle cx="${hotspotX}" cy="${hotspotY}" r="2" fill="transparent"/>
</svg>`;
}

/** Generate a simple placeholder SVG for non-arrow cursor types */
function placeholderSvg(label, size = 24) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" fill="none" stroke="#ffffff30" stroke-width="1" rx="3"/>
  <text x="${size / 2}" y="${size / 2 + 5}" text-anchor="middle" font-size="10" fill="#ffffff50" font-family="monospace">${label}</text>
</svg>`;
}

// ── Main ─────────────────────────────────────────────────────────────────

async function main() {
  const url = process.argv[2];
  if (!url) {
    console.error("Usage: node scripts/sweezy2screenrec.cjs <sweezy-cursor-url>");
    process.exit(1);
  }

  console.log(`Fetching: ${url}`);
  const html = (await fetchUrl(url)).toString("utf-8");

  // Extract the data-cursor-pack-json attribute from the page
  const jsonMatch = html.match(/data-cursor-pack-json='([^']+)'/);
  if (!jsonMatch) {
    console.error("Could not find cursor-pack-json on the page. Not a valid Sweezy cursor page?");
    process.exit(1);
  }

  // Parse the JSON (it's HTML-entity encoded, so decode first)
  const rawJson = jsonMatch[1]
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
  const sweezy = JSON.parse(rawJson);

  console.log(`Found cursor: "${sweezy.name}"`);
  console.log(`  Cursor PNG: ${sweezy.cursor.path}`);
  console.log(`  Cursor size: ${sweezy.cursor.width}×${sweezy.cursor.height}`);
  console.log(`  Hotspot: (${sweezy.cursor.offsetX}, ${sweezy.cursor.offsetY})`);

  if (sweezy.pointer) {
    console.log(`  Pointer PNG: ${sweezy.pointer.path}`);
  }

  // Download cursor PNG
  console.log("\nDownloading cursor PNG...");
  const cursorPng = await fetchUrl(sweezy.cursor.path);
  const cursorB64 = cursorPng.toString("base64");
  const cursorDataUrl = `data:image/png;base64,${cursorB64}`;

  // Download pointer PNG (if different from cursor)
  let pointerDataUrl = cursorDataUrl;
  let pointerWidth = sweezy.cursor.width;
  let pointerHeight = sweezy.cursor.height;
  let pointerHotspotX = sweezy.cursor.offsetX;
  let pointerHotspotY = sweezy.cursor.offsetY;

  if (sweezy.pointer && sweezy.pointer.path !== sweezy.cursor.path) {
    console.log("Downloading pointer PNG...");
    try {
      const pointerPng = await fetchUrl(sweezy.pointer.path);
      const pointerB64 = pointerPng.toString("base64");
      pointerDataUrl = `data:image/png;base64,${pointerB64}`;
      pointerWidth = sweezy.pointer.width;
      pointerHeight = sweezy.pointer.height;
      pointerHotspotX = sweezy.pointer.offsetX;
      pointerHotspotY = sweezy.pointer.offsetY;
    } catch (e) {
      console.warn(`  Pointer download failed, reusing cursor.`);
    }
  }

  // Build cursor SVGs
  const defaultSvg = pngToCursorSvg(
    cursorDataUrl,
    sweezy.cursor.width,
    sweezy.cursor.height,
    sweezy.cursor.offsetX,
    sweezy.cursor.offsetY
  );

  const pointerSvg = pngToCursorSvg(
    pointerDataUrl,
    pointerWidth,
    pointerHeight,
    pointerHotspotX,
    pointerHotspotY
  );

  // Generate a unique pack ID
  const packId = `sweezy-${slugify(sweezy.name)}`;
  const category = sweezy.collection?.slug || "custom";
  const mapCategory = {
    "among-us": "gaming",
    gaming: "gaming",
    minimal: "minimal",
    presentation: "presentation",
    accessibility: "accessibility",
  };
  const mappedCategory = mapCategory[category] || "custom";

  const pack = {
    id: packId,
    name: sweezy.name,
    author: "Sweezy Cursors",
    version: "1.0.0",
    description: `Imported from Sweezy Cursors. Original: ${url}`,
    thumbnail: `data:image/png;base64,${cursorB64}`,
    source: "imported",
    category: mappedCategory,
    cursors: {
      default: { svg: defaultSvg, width: sweezy.cursor.width, height: sweezy.cursor.height, hotspotX: sweezy.cursor.offsetX, hotspotY: sweezy.cursor.offsetY },
      pointer: { svg: pointerSvg, width: pointerWidth, height: pointerHeight, hotspotX: pointerHotspotX, hotspotY: pointerHotspotY },
      text: { svg: placeholderSvg("TEXT"), width: 24, height: 24, hotspotX: 10, hotspotY: 10 },
      crosshair: { svg: placeholderSvg("+"), width: 24, height: 24, hotspotX: 12, hotspotY: 12 },
      wait: { svg: placeholderSvg("◷"), width: 24, height: 24, hotspotX: 12, hotspotY: 12 },
      move: { svg: placeholderSvg("✥"), width: 24, height: 24, hotspotX: 12, hotspotY: 12 },
      "resize-ns": { svg: placeholderSvg("↕"), width: 24, height: 24, hotspotX: 12, hotspotY: 12 },
      "resize-ew": { svg: placeholderSvg("↔"), width: 24, height: 24, hotspotX: 12, hotspotY: 12 },
      "resize-nesw": { svg: placeholderSvg("⤡"), width: 24, height: 24, hotspotX: 12, hotspotY: 12 },
      "resize-nwse": { svg: placeholderSvg("⤢"), width: 24, height: 24, hotspotX: 12, hotspotY: 12 },
      "not-allowed": { svg: placeholderSvg("⊘"), width: 24, height: 24, hotspotX: 12, hotspotY: 12 },
      help: { svg: placeholderSvg("?"), width: 24, height: 24, hotspotX: 12, hotspotY: 12 },
      progress: { svg: placeholderSvg("⌛"), width: 24, height: 24, hotspotX: 12, hotspotY: 12 },
      "zoom-in": { svg: placeholderSvg("⊕"), width: 24, height: 24, hotspotX: 12, hotspotY: 12 },
      "zoom-out": { svg: placeholderSvg("⊖"), width: 24, height: 24, hotspotX: 12, hotspotY: 12 },
      grab: { svg: placeholderSvg("✋"), width: 24, height: 24, hotspotX: 12, hotspotY: 12 },
      grabbing: { svg: placeholderSvg("✊"), width: 24, height: 24, hotspotX: 12, hotspotY: 12 },
      custom: { svg: defaultSvg, width: sweezy.cursor.width, height: sweezy.cursor.height, hotspotX: sweezy.cursor.offsetX, hotspotY: sweezy.cursor.offsetY },
    },
  };

  // Ensure output directory exists
  const outDir = path.join(__dirname, "..", "assets", "cursor-packs");
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  const filename = `${packId}.cursorpack.json`;
  const filepath = path.join(outDir, filename);
  fs.writeFileSync(filepath, JSON.stringify(pack, null, 2), "utf-8");
  console.log(`\nPack saved: ${filepath}`);
  console.log(`Import this file via the Custom Packs section in ScreenRec.`);
  console.log(`  Or: drag-and-drop into CursorPackManager.`);
}

main().catch((err) => {
  console.error("Error:", err.message);
  process.exit(1);
});
