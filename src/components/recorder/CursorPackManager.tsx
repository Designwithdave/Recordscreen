/**
 * CursorPackManager — User cursor pack library management
 *
 * Allows users to:
 *   - View imported/custom cursor packs
 *   - Rename packs
 *   - Delete packs
 *   - Duplicate packs
 *   - Export packs as JSON
 *   - Import new packs from files
 */

import { useState, useCallback, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Plus,
  Download,
  Trash2,
  Copy,
  Pencil,
  Check,
  X,
  Upload,
  Package,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/use-toast";
import type { CursorPack } from "@/lib/cursorPack";
import { getCustomPacks } from "@/lib/cursorPack";
import {
  removeUserPack,
  renameUserPack,
  duplicateUserPack,
  exportUserPack,
  addUserPack,
} from "@/lib/cursorPackStore";
import { importCursorPack, isCursorPackFile } from "@/lib/cursorPackImporter";

type CursorPackManagerProps = {
  onPackImported?: (pack: CursorPack) => void;
};

export default function CursorPackManager({ onPackImported }: CursorPackManagerProps) {
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [customPacks, setCustomPacks] = useState<CursorPack[]>(getCustomPacks());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [importing, setImporting] = useState(false);

  const refresh = useCallback(() => {
    setCustomPacks(getCustomPacks());
  }, []);

  const handleImportClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImporting(true);
    try {
      const result = await importCursorPack(file);
      if (result.success && result.pack) {
        toast({
          title: "Pack imported",
          description: `"${result.pack.name}" has been added to your library.`,
        });
        onPackImported?.(result.pack);
        refresh();
      } else {
        toast({
          title: "Import failed",
          description: result.error || "Could not import cursor pack.",
          variant: "destructive",
        });
      }
    } catch {
      toast({
        title: "Import error",
        description: "An unexpected error occurred during import.",
        variant: "destructive",
      });
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleRename = (packId: string) => {
    const pack = customPacks.find((p) => p.id === packId);
    if (pack) {
      setEditingId(packId);
      setEditName(pack.name);
    }
  };

  const handleSaveRename = (packId: string) => {
    if (editName.trim()) {
      renameUserPack(packId, editName.trim());
      refresh();
    }
    setEditingId(null);
    setEditName("");
  };

  const handleCancelRename = () => {
    setEditingId(null);
    setEditName("");
  };

  const handleDelete = (packId: string) => {
    removeUserPack(packId);
    refresh();
    toast({
      title: "Pack removed",
      description: "Cursor pack has been removed from your library.",
    });
  };

  const handleDuplicate = (packId: string) => {
    const dup = duplicateUserPack(packId);
    if (dup) {
      refresh();
      toast({
        title: "Pack duplicated",
        description: `"${dup.name}" has been created.`,
      });
    }
  };

  const handleExport = (packId: string) => {
    const json = exportUserPack(packId);
    if (!json) {
      toast({
        title: "Export failed",
        description: "Could not export the cursor pack.",
        variant: "destructive",
      });
      return;
    }

    const pack = customPacks.find((p) => p.id === packId);
    const filename = pack
      ? `${pack.name.replace(/\s+/g, "-").toLowerCase()}.json`
      : "cursor-pack.json";

    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);

    toast({
      title: "Pack exported",
      description: `Saved as ${filename}`,
    });
  };

  if (customPacks.length === 0) {
    return (
      <div className="space-y-3">
        <div className="flex flex-col items-center gap-3 py-8 text-white/30">
          <Package className="h-10 w-10 opacity-20" />
          <p className="text-xs">No custom cursor packs yet</p>
          <Button
            variant="outline"
            size="sm"
            onClick={handleImportClick}
            disabled={importing}
            className="h-8 rounded-xl text-xs border-white/8 hover:border-white/15"
          >
            <Upload className="h-3 w-3 mr-1.5" />
            Import Pack
          </Button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,.zip,.cur,.ani"
          onChange={handleFileChange}
          className="hidden"
        />
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between mb-2">
        <p className="text-[11px] uppercase tracking-[0.22em] text-white/45">
          My Cursor Packs ({customPacks.length})
        </p>
        <Button
          variant="ghost"
          size="sm"
          onClick={handleImportClick}
          disabled={importing}
          className="h-7 rounded-lg text-[11px] hover:bg-white/5"
        >
          <Plus className="h-3 w-3 mr-1" />
          Import
        </Button>
      </div>

      <AnimatePresence>
        {customPacks.map((pack) => (
          <motion.div
            key={pack.id}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            className="flex items-center gap-3 rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2.5"
          >
            <div className="h-8 w-8 shrink-0 rounded-lg bg-white/[0.04] border border-white/5 flex items-center justify-center">
              {pack.cursors.default?.svg ? (
                <div
                  className="w-5 h-5"
                  dangerouslySetInnerHTML={{ __html: pack.cursors.default.svg }}
                />
              ) : (
                <Package className="h-3.5 w-3.5 text-white/20" />
              )}
            </div>

            <div className="flex-1 min-w-0">
              {editingId === pack.id ? (
                <div className="flex items-center gap-1.5">
                  <Input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="h-7 rounded-lg text-xs bg-white/[0.06] border-white/10"
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleSaveRename(pack.id);
                      if (e.key === "Escape") handleCancelRename();
                    }}
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => handleSaveRename(pack.id)}
                    className="h-6 w-6"
                  >
                    <Check className="h-3 w-3" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={handleCancelRename}
                    className="h-6 w-6"
                  >
                    <X className="h-3 w-3" />
                  </Button>
                </div>
              ) : (
                <div>
                  <p className="text-sm font-medium text-white/80 truncate">
                    {pack.name}
                  </p>
                  <p className="text-[10px] text-white/30">
                    {pack.author} · v{pack.version}
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              <Button
                variant="ghost"
                size="icon"
                onClick={() => handleRename(pack.id)}
                className="h-7 w-7 hover:bg-white/5"
                title="Rename"
              >
                <Pencil className="h-3 w-3 text-white/40" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => handleDuplicate(pack.id)}
                className="h-7 w-7 hover:bg-white/5"
                title="Duplicate"
              >
                <Copy className="h-3 w-3 text-white/40" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => handleExport(pack.id)}
                className="h-7 w-7 hover:bg-white/5"
                title="Export"
              >
                <Download className="h-3 w-3 text-white/40" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => handleDelete(pack.id)}
                className="h-7 w-7 hover:bg-red-500/10"
                title="Delete"
              >
                <Trash2 className="h-3 w-3 text-red-400/60" />
              </Button>
            </div>
          </motion.div>
        ))}
      </AnimatePresence>

      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.zip,.cur,.ani"
        onChange={handleFileChange}
        className="hidden"
      />
    </div>
  );
}
