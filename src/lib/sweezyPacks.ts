/**
 * sweezyPacks.ts
 *
 * Auto-registers Sweezy Custom Cursor packs on module import.
 * Imported JSON files are statically bundled by Vite.
 */

import { registerCursorPack, type CursorPack } from "./cursorPack";
import { normalizePackCursors } from "./cursorNormalizer";

import amongUsTwerk from "../../assets/cursor-packs/sweezy-among-us-yellow-twerk-animated.cursorpack.json";
import sanrioHelloKitty from "../../assets/cursor-packs/sweezy-sanrio-hello-kitty-bow-arrow.cursorpack.json";
import kawaiiWatermelon from "../../assets/cursor-packs/sweezy-kawaii-hello-kitty-watermelon-slice-arrow.cursorpack.json";
import soloLeveling from "../../assets/cursor-packs/sweezy-solo-leveling-sung-jin-woo-dark-flames-animated.cursorpack.json";
import prideAmongUsBi from "../../assets/cursor-packs/sweezy-pride-among-us-bi-sus.cursorpack.json";
import goForItNakamura from "../../assets/cursor-packs/sweezy-go-for-it-nakamura-kun-okuto-nakamura-animated.cursorpack.json";
import spongebobSpatula from "../../assets/cursor-packs/sweezy-spongebob-squarepants-038-spatula.cursorpack.json";
import onePieceChildLuffy from "../../assets/cursor-packs/sweezy-one-piece-netflix-child-luffy-devil-fruit.cursorpack.json";
import onePieceLuffyFlag from "../../assets/cursor-packs/sweezy-one-piece-netflix-monkey-d-luffy-straw-hat-pirates-flag.cursorpack.json";
import onePieceSmoker from "../../assets/cursor-packs/sweezy-one-piece-netflix-smoker-jitte.cursorpack.json";
import cavemanYeti from "../../assets/cursor-packs/sweezy-caveman-stone-arrow-yeti-hand.cursorpack.json";
import drakeIceman from "../../assets/cursor-packs/sweezy-drake-iceman-hand-glove-animated.cursorpack.json";

const SWEEZY_PACKS: CursorPack[] = [
  amongUsTwerk,
  sanrioHelloKitty,
  kawaiiWatermelon,
  soloLeveling,
  prideAmongUsBi,
  goForItNakamura,
  spongebobSpatula,
  onePieceChildLuffy,
  onePieceLuffyFlag,
  onePieceSmoker,
  cavemanYeti,
  drakeIceman,
] as CursorPack[];

export function registerSweezyPacks(): void {
  for (const pack of SWEEZY_PACKS) {
    const normalizedCursors = normalizePackCursors(pack.cursors);
    registerCursorPack({
      ...pack,
      cursors: normalizedCursors,
      source: "imported" as const,
      category: pack.category || "custom",
    });
  }
}

// Auto-register on import, but skips if already present (idempotent)
registerSweezyPacks();
