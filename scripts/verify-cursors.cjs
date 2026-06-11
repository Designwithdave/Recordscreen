const fs = require("fs");
const path = require("path");

const dir = path.join(__dirname, "..", "assets", "cursor-packs");
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));

const REQ_TYPES = ["default", "pointer"];
let ok = 0;
let fail = 0;

for (const file of files) {
  const pack = JSON.parse(fs.readFileSync(path.join(dir, file), "utf-8"));
  for (const t of REQ_TYPES) {
    const c = pack.cursors[t];
    if (!c) {
      console.log(`  ${pack.name} / ${t}: MISSING`);
      fail++;
      continue;
    }
    const hasImage = /<image\s[^>]*href=["'](data:image\/[^"']+)["']/.test(c.svg);
    const hasSvg = c.svg.includes("<svg");
    const status = hasImage && hasSvg ? "OK" : "FAIL";
    if (status === "OK") ok++;
    else {
      fail++;
      console.log(`  ${pack.name} / ${t}: image=${hasImage} svg=${hasSvg} w=${c.width} h=${c.height}`);
    }
  }
}

console.log(`\n${files.length} packs, ${REQ_TYPES.length} types each → ${ok} OK, ${fail} failures`);
