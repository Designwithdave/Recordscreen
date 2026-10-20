/**
 * CursorThemeGallery — Theme selector with preview cards
 *
 * Displays all available cursor packs (built-in, koso, imported)
 * with preview thumbnails and selection state.
 */

import { useState, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Search01Icon, Tick01Icon, EyeIcon } from "hugeicons-react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { CursorPack } from "@/lib/cursorPack";
import {
  getBuiltInPacks,
  getKosoPacks,
  getCustomPacks,
  validateCursorPack,
} from "@/lib/cursorPack";
import {
  getCursorPackPreviewSvg,
  packCursorsToDataUrls,
} from "@/lib/cursorPackImporter";

type CursorThemeGalleryProps = {
  selectedPackId: string | null;
  onSelectPack: (packId: string) => void;
  size?: "sm" | "md" | "lg";
};

const cardBase =
  "relative rounded-2xl border transition-all duration-200 cursor-pointer group";

function CursorPackCard({
  pack,
  isSelected,
  onSelect,
}: {
  pack: CursorPack;
  isSelected: boolean;
  onSelect: () => void;
}) {
  const previewSvg = getCursorPackPreviewSvg(pack);

  return (
    <motion.button
      whileHover={{ scale: 1.02 }}
      whileTap={{ scale: 0.98 }}
      onClick={onSelect}
      className={cn(
        cardBase,
        "p-4 flex flex-col gap-2 w-full text-left",
        isSelected
          ? "border-lime-500/60 bg-lime-500/[0.08] shadow-[0_0_20px_rgba(139,92,246,0.15)]"
          : "border-border/8 bg-secondary hover:border-border/15 hover:bg-accent"
      )}
    >
      {isSelected && (
        <div className="absolute top-2 right-2 h-5 w-5 rounded-full bg-lime-500 flex items-center justify-center">
          <Tick01Icon className="h-3 w-3 text-foreground" />
        </div>
      )}

      {/* Preview */}
      <div className="h-12 flex items-center justify-center rounded-xl bg-secondary border border-border/5 overflow-hidden">
        {previewSvg ? (
          <div
            className="w-8 h-8"
            dangerouslySetInnerHTML={{ __html: previewSvg }}
          />
        ) : (
          <span className="text-[10px] text-foreground/25">Cursor</span>
        )}
      </div>

      <div>
        <p className="text-sm font-medium text-foreground/85 truncate">
          {pack.name}
        </p>
        <p className="text-[10px] text-foreground/35 mt-0.5 capitalize">
          {pack.category}
          {pack.source === "koso" && " · Koso"}
          {pack.source === "imported" && " · Imported"}
        </p>
      </div>
    </motion.button>
  );
}

export default function CursorThemeGallery({
  selectedPackId,
  onSelectPack,
  size = "md",
}: CursorThemeGalleryProps) {
  const [search, setSearch] = useState("");
  const [previewPackId, setPreviewPackId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState("all");

  const allPacks = useMemo(() => {
    const builtIn = getBuiltInPacks();
    const koso = getKosoPacks();
    const custom = getCustomPacks();
    return { builtIn, koso, custom, all: [...builtIn, ...koso, ...custom] };
  }, []);

  const filteredPacks = useMemo(() => {
    let packs = allPacks.all;
    if (activeTab === "built-in") packs = allPacks.builtIn;
    if (activeTab === "koso") packs = allPacks.koso;
    if (activeTab === "custom") packs = allPacks.custom;

    if (search.trim()) {
      const q = search.toLowerCase();
      packs = packs.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
      );
    }
    return packs;
  }, [allPacks, activeTab, search]);

  const selectedPack = useMemo(
    () => allPacks.all.find((p) => p.id === selectedPackId),
    [allPacks.all, selectedPackId]
  );

  const previewPack = previewPackId
    ? allPacks.all.find((p) => p.id === previewPackId)
    : selectedPack;

  // Get data URLs for preview
  const previewDataUrls = useMemo(() => {
    if (!previewPack) return {};
    return packCursorsToDataUrls(previewPack);
  }, [previewPack]);

  const gridCols = size === "sm" ? "grid-cols-2" : size === "lg" ? "grid-cols-4" : "grid-cols-3";

  return (
    <div className="space-y-3">
      {/* Search */}
      <div className="relative">
        <Search01Icon className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-foreground/25" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search cursor themes..."
          className="h-9 pl-9 rounded-xl text-xs bg-secondary border-border/8"
        />
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="h-8 p-0.5 bg-secondary rounded-xl border border-border/5">
          <TabsTrigger value="all" className="h-7 text-[11px] px-3 rounded-lg">
            All
          </TabsTrigger>
          <TabsTrigger value="built-in" className="h-7 text-[11px] px-3 rounded-lg">
            Built-in
          </TabsTrigger>
          <TabsTrigger value="koso" className="h-7 text-[11px] px-3 rounded-lg">
            Koso
          </TabsTrigger>
          {allPacks.custom.length > 0 && (
            <TabsTrigger value="custom" className="h-7 text-[11px] px-3 rounded-lg">
              My Packs
            </TabsTrigger>
          )}
        </TabsList>

        <TabsContent value={activeTab} className="mt-3">
          {filteredPacks.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-8 text-foreground/30">
              <EyeIcon className="h-8 w-8 opacity-30" />
              <p className="text-xs">No cursor packs found</p>
            </div>
          ) : (
            <div className={cn("grid gap-2", gridCols)}>
              <AnimatePresence mode="popLayout">
                {filteredPacks.map((pack) => (
                  <motion.div
                    key={pack.id}
                    layout
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    transition={{ duration: 0.15 }}
                  >
                    <CursorPackCard
                      pack={pack}
                      isSelected={selectedPackId === pack.id}
                      onSelect={() => {
                        /*
                         * Refuse to select a pack that cannot draw.
                         *
                         * Without this the failure surfaces much later and much
                         * less clearly: the pack is chosen, the preview quietly
                         * falls back to the built-in arrow, and "the cursor pack
                         * feature is broken" is the reasonable conclusion. Every
                         * shipped pack passes today (see `cursorPackData.test.ts`),
                         * so this only fires on a bad import.
                         */
                        if (!validateCursorPack(pack.id).valid) return;
                        onSelectPack(pack.id);
                        setPreviewPackId(pack.id);
                      }}
                    />
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Preview panel */}
      <AnimatePresence>
        {previewPack && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <div className="rounded-2xl border border-border/10 bg-secondary p-4 space-y-3 mt-2">
              <p className="text-[11px] uppercase tracking-[0.22em] text-foreground/45">
                Preview — {previewPack.name}
              </p>
              <div className="flex items-center gap-4 flex-wrap">
                {(["default", "pointer", "text", "move", "crosshair", "wait"] as const).map(
                  (type) => {
                    const cursor = previewPack.cursors[type];
                    const dataUrl = previewDataUrls[type];
                    return (
                      <div key={type} className="flex flex-col items-center gap-1.5">
                        <div className="h-10 w-10 rounded-lg bg-secondary border border-border/5 flex items-center justify-center">
                          {cursor?.svg ? (
                            <div
                              className="w-6 h-6"
                              dangerouslySetInnerHTML={{ __html: cursor.svg }}
                            />
                          ) : (
                            <span className="text-[9px] text-foreground/20">—</span>
                          )}
                        </div>
                        <span className="text-[9px] text-foreground/30 capitalize">
                          {type === "default" ? "Arrow" : type}
                        </span>
                      </div>
                    );
                  }
                )}
              </div>
              {previewPack.description && (
                <p className="text-[11px] text-foreground/40 leading-relaxed">
                  {previewPack.description}
                </p>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
