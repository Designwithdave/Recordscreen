import { useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Cancel01Icon, Search01Icon } from "hugeicons-react";
import { cn } from "@/lib/utils";

export type ShortcutContext = "global" | "editor" | "recording" | "presentation";

type Shortcut = {
  keys: string[];
  desc: string;
  contexts: ShortcutContext[];
};

type ShortcutSection = {
  title: string;
  context: ShortcutContext;
  shortcuts: Shortcut[];
};

function modLabel(): string {
  if (typeof navigator !== "undefined" && /Mac|iPod|iPhone|iPad/.test(navigator.platform)) {
    return "Cmd";
  }
  return "Ctrl";
}

function renderKeys(keys: string[]): string {
  const mod = modLabel();
  return keys
    .map((k) => k.replace("Mod", mod).replace("Cmd/Ctrl", mod).replace("Ctrl/Cmd", mod))
    .join(" ");
}

const SECTIONS: ShortcutSection[] = [
  {
    title: "Global",
    context: "global",
    shortcuts: [
      { keys: ["Mod", "N"], desc: "New project", contexts: ["global"] },
      { keys: ["Mod", ","], desc: "Settings", contexts: ["global"] },
      { keys: ["?"], desc: "Show keyboard shortcuts", contexts: ["global", "editor", "recording", "presentation"] },
      { keys: ["Esc"], desc: "Close overlay / cancel action", contexts: ["global", "editor", "recording", "presentation"] },
    ],
  },
  {
    title: "Timeline & Playback",
    context: "editor",
    shortcuts: [
      { keys: ["Space"], desc: "Play / Pause", contexts: ["editor", "recording"] },
      { keys: ["←", "→"], desc: "Seek frame by frame", contexts: ["editor"] },
      { keys: ["Mod", "Scroll"], desc: "Zoom timeline", contexts: ["editor"] },
      { keys: ["I"], desc: "Set trim start at playhead", contexts: ["editor"] },
      { keys: ["O"], desc: "Set trim end at playhead", contexts: ["editor"] },
    ],
  },
  {
    title: "Project",
    context: "editor",
    shortcuts: [
      { keys: ["Mod", "S"], desc: "Save project", contexts: ["editor"] },
      { keys: ["Mod", "Shift", "S"], desc: "Save project as...", contexts: ["editor"] },
      { keys: ["Mod", "O"], desc: "Open project", contexts: ["editor"] },
    ],
  },
  {
    title: "Recording",
    context: "recording",
    shortcuts: [
      { keys: ["Mod", "Shift", "R"], desc: "Start / Stop recording", contexts: ["recording"] },
      { keys: ["Mod", "Shift", "P"], desc: "Pause / Resume recording", contexts: ["recording"] },
      { keys: ["Mod", "Shift", "M"], desc: "Minimize to floating widget", contexts: ["recording"] },
      { keys: ["Mod", "Shift", "U"], desc: "Mute / Unmute microphone", contexts: ["recording"] },
    ],
  },
  {
    title: "Presentation & Annotations",
    context: "presentation",
    shortcuts: [
      { keys: ["V"], desc: "Select tool", contexts: ["presentation"] },
      { keys: ["R"], desc: "Rectangle tool", contexts: ["presentation"] },
      { keys: ["T"], desc: "Text tool", contexts: ["presentation"] },
      { keys: ["A"], desc: "Arrow tool", contexts: ["presentation"] },
      { keys: ["B"], desc: "Blur / Pixelate tool", contexts: ["presentation"] },
      { keys: ["S"], desc: "Spotlight tool", contexts: ["presentation"] },
      { keys: ["Del"], desc: "Delete selected layer", contexts: ["presentation"] },
      { keys: ["Mod", "G"], desc: "Group selected layers", contexts: ["presentation"] },
      { keys: ["Mod", "Shift", "G"], desc: "Ungroup selected group", contexts: ["presentation"] },
      { keys: ["Mod", "Z"], desc: "Undo", contexts: ["presentation", "editor"] },
      { keys: ["Mod", "Shift", "Z"], desc: "Redo", contexts: ["presentation", "editor"] },
    ],
  },
];

interface KeyboardShortcutsOverlayProps {
  open: boolean;
  onClose: () => void;
  context?: ShortcutContext;
}

export function KeyboardShortcutsOverlay({
  open,
  onClose,
  context = "global",
}: KeyboardShortcutsOverlayProps) {
  const [query, setQuery] = useState("");

  const filteredSections = useMemo(() => {
    const q = query.trim().toLowerCase();
    return SECTIONS.map((section) => {
      const matches = section.shortcuts.filter(
        (s) =>
          s.desc.toLowerCase().includes(q) ||
          renderKeys(s.keys).toLowerCase().includes(q) ||
          section.title.toLowerCase().includes(q)
      );
      return { ...section, shortcuts: matches };
    }).filter((section) => section.shortcuts.length > 0);
  }, [query]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[140] flex items-center justify-center"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <div className="absolute inset-0 bg-background/70 backdrop-blur-sm" />
          <motion.div
            initial={{ opacity: 0, scale: 0.92, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 8 }}
            className="relative w-full max-w-lg mx-4 bg-card border border-border rounded-2xl shadow-2xl flex flex-col max-h-[85vh] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 p-5 border-b border-border/50">
              <div>
                <h2 className="font-bold text-base">Keyboard Shortcuts</h2>
                <p className="text-[10px] text-muted-foreground mt-0.5">
                  Press any key to jump, or search below
                </p>
              </div>
              <button
                onClick={onClose}
                className="h-7 w-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
              >
                <Cancel01Icon className="h-4 w-4" />
              </button>
            </div>

            {/* Search */}
            <div className="px-5 py-3 border-b border-border/50">
              <div className="relative">
                <Search01Icon className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <input
                  autoFocus
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search shortcuts..."
                  className="w-full h-9 pl-9 pr-3 rounded-xl bg-secondary/40 border border-border/30 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
              </div>
            </div>

            {/* Shortcuts list */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {filteredSections.length === 0 ? (
                <div className="text-center text-xs text-muted-foreground py-8">
                  No shortcuts match “{query}”
                </div>
              ) : (
                filteredSections.map((section) => {
                  const isDimmed = section.context !== context && section.context !== "global";
                  return (
                    <div
                      key={section.title}
                      className={cn("transition-opacity", isDimmed && "opacity-40")}
                    >
                      <h3 className="text-[10px] font-semibold uppercase tracking-[0.16em] text-foreground/50 mb-2">
                        {section.title}
                        {isDimmed && <span className="ml-1.5 normal-case text-muted-foreground">(inactive here)</span>}
                      </h3>
                      <div className="space-y-1.5">
                        {section.shortcuts.map((shortcut, idx) => {
                          const keyText = renderKeys(shortcut.keys);
                          return (
                            <div
                              key={`${section.title}-${idx}`}
                              className="flex items-center justify-between gap-3 text-xs py-1"
                            >
                              <span className="text-muted-foreground">{shortcut.desc}</span>
                              <kbd className="shrink-0 px-2 py-1 rounded bg-muted/60 border border-border font-mono text-foreground text-[11px]">
                                {keyText}
                              </kbd>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer */}
            <div className="px-5 py-3 border-t border-border/50 text-[10px] text-muted-foreground flex items-center justify-between">
              <span>
                Press <kbd className="px-1 py-0.5 rounded bg-muted/40 border border-border/60">Esc</kbd> or click outside to close
              </span>
              <span className="text-foreground/40">{modLabel()} = modifier key</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default KeyboardShortcutsOverlay;
