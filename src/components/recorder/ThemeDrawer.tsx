import { useState, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Search01Icon, Tick01Icon, SparklesIcon, EyeIcon } from "hugeicons-react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  getBuiltInPacks,
  getKosoPacks,
  getCustomPacks,
  type CursorPack,
} from "@/lib/cursorPack";
import { getCursorPackPreviewSvg } from "@/lib/cursorPackImporter";

type ThemeDrawerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedPackId: string | null;
  onSelectPack: (packId: string) => void;
};

const CATEGORY_TABS = [
  { id: "all", label: "All" },
  { id: "built-in", label: "Built-in" },
  { id: "presentation", label: "Presentation" },
  { id: "accessibility", label: "Accessibility" },
  { id: "gaming", label: "Gaming" },
  { id: "minimal", label: "Minimal" },
];

export default function ThemeDrawer({
  open,
  onOpenChange,
  selectedPackId,
  onSelectPack,
}: ThemeDrawerProps) {
  const [search, setSearch] = useState("");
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
    else if (activeTab === "koso") packs = allPacks.koso;
    else if (activeTab === "custom") packs = allPacks.custom;
    else if (activeTab !== "all") {
      packs = allPacks.all.filter((p) => p.category === activeTab);
    }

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

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-[420px] sm:max-w-[420px] p-0 border-l border-border/10 bg-card shadow-2xl"
        showClose={false}
      >
        <SheetHeader className="px-5 pt-5 pb-0 space-y-1">
          <SheetTitle className="text-base text-foreground/90 flex items-center gap-2">
            <SparklesIcon className="h-4 w-4 text-lime-400" />
            Cursor Themes
          </SheetTitle>
          <SheetDescription className="text-xs text-foreground/40">
            Browse and select a cursor theme for recording
          </SheetDescription>
        </SheetHeader>

        <div className="px-5 pt-4 space-y-4 h-full flex flex-col">
          {/* Search */}
          <div className="relative shrink-0">
            <Search01Icon className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-foreground/25" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search cursor themes..."
              className="h-9 pl-9 rounded-xl text-xs bg-secondary border-border/8"
            />
          </div>

          {/* Category Tabs */}
          <div className="flex flex-wrap gap-1 shrink-0">
            {CATEGORY_TABS.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "px-3 py-1.5 text-[11px] rounded-lg font-medium transition-all duration-150",
                  activeTab === tab.id
                    ? "bg-accent text-foreground"
                    : "text-foreground/40 hover:text-foreground/70 hover:bg-secondary"
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Theme Grid */}
          <div className="flex-1 overflow-y-auto min-h-0 scrollbar-thin scrollbar-thumb-white/10 scrollbar-track-transparent">
            {filteredPacks.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-12 text-foreground/30">
                <EyeIcon className="h-8 w-8 opacity-30" />
                <p className="text-xs">No themes found</p>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2 pb-4">
                <AnimatePresence mode="popLayout">
                  {filteredPacks.map((pack) => (
                    <motion.button
                      key={pack.id}
                      layout
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      transition={{ duration: 0.15 }}
                      onClick={() => onSelectPack(pack.id)}
                      className={cn(
                        "relative flex flex-col gap-2 p-3 rounded-2xl border text-left transition-all duration-200 group",
                        selectedPackId === pack.id
                          ? "border-lime-500/50 bg-lime-500/[0.08] shadow-[0_0_20px_rgba(139,92,246,0.12)]"
                          : "border-border/8 bg-secondary hover:border-border/15 hover:bg-accent"
                      )}
                    >
                      {selectedPackId === pack.id && (
                        <div className="absolute top-2 right-2 h-5 w-5 rounded-full bg-lime-500 flex items-center justify-center z-10">
                          <Tick01Icon className="h-3 w-3 text-foreground" />
                        </div>
                      )}

                      {/* Cursor Preview SVG */}
                      <div className="h-14 flex items-center justify-center rounded-xl bg-secondary border border-border/5">
                        {getCursorPackPreviewSvg(pack) ? (
                          <div
                            className="w-10 h-10"
                            dangerouslySetInnerHTML={{
                              __html: getCursorPackPreviewSvg(pack) ?? "",
                            }}
                          />
                        ) : (
                          <span className="text-[10px] text-foreground/20">Cursor</span>
                        )}
                      </div>

                      <div className="min-w-0">
                        <p className="text-xs font-medium text-foreground/80 truncate">
                          {pack.name}
                        </p>
                        <p className="text-[10px] text-foreground/35 mt-0.5 capitalize truncate">
                          {pack.category}
                          {pack.source === "koso" && " · Koso"}
                          {pack.source === "imported" && " · Imported"}
                        </p>
                      </div>
                    </motion.button>
                  ))}
                </AnimatePresence>
              </div>
            )}
          </div>

          {/* Selected Theme Preview */}
          {selectedPack && (
            <div className="shrink-0 rounded-2xl border border-border/8 bg-secondary p-4 mt-auto">
              <p className="text-[10px] uppercase tracking-[0.2em] text-foreground/35 mb-2">
                Current Theme
              </p>
              <div className="flex items-center gap-4">
                <div className="h-14 w-14 rounded-xl bg-secondary border border-border/5 flex items-center justify-center">
                  {getCursorPackPreviewSvg(selectedPack) ? (
                    <div
                      className="w-10 h-10"
                      dangerouslySetInnerHTML={{
                        __html: getCursorPackPreviewSvg(selectedPack) ?? "",
                      }}
                    />
                  ) : (
                    <span className="text-[10px] text-foreground/20">—</span>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-foreground/85 truncate">
                    {selectedPack.name}
                  </p>
                  <p className="text-[10px] text-foreground/40 mt-0.5 capitalize">
                    {selectedPack.category}
                  </p>
                  {selectedPack.description && (
                    <p className="text-[10px] text-foreground/30 mt-1 line-clamp-2">
                      {selectedPack.description}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
