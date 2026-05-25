/**
 * SourcePickerModal
 *
 * Shows all available screen/window sources returned by desktopCapturer
 * (or a browser fallback) with thumbnails, grouped into "Screens" and "Windows".
 * The user clicks one to confirm, then the modal fires onConfirm(source).
 */

import React, { useEffect, useRef, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import { Monitor, AppWindow, RefreshCw, X, CheckCircle2, Loader2 } from "lucide-react";
import { nativeBridge } from "@/lib/nativeBridge";
import type { CaptureSource } from "@/lib/nativeBridge";
import { Z_INDEX } from "@/lib/zIndex";

interface SourcePickerModalProps {
  /** Whether the modal is open */
  open: boolean;
  /** Called when user confirms a source */
  onConfirm: (source: CaptureSource) => void;
  /** Called when user closes without picking */
  onClose: () => void;
  /** Render as an attached panel instead of a detached modal. */
  presentation?: "modal" | "attached";
}

const TabButton = ({
  active,
  icon,
  label,
  count,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  count: number;
  onClick: () => void;
}) => (
  <button
    onClick={onClick}
    className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all duration-150 ${
      active
        ? "text-white"
        : "text-muted-foreground hover:text-foreground/80"
    }`}
    style={
      active
        ? {
            background:
              "linear-gradient(135deg, rgba(139,92,246,0.35) 0%, rgba(99,60,220,0.25) 100%)",
            border: "1px solid rgba(139,92,246,0.4)",
            boxShadow: "0 0 12px rgba(139,92,246,0.2)",
          }
        : { border: "1px solid transparent" }
    }
  >
    {icon}
    {label}
    {count > 0 && (
      <span
        className="ml-0.5 text-[10px] px-1.5 py-0.5 rounded-full"
        style={{
          background: active
            ? "rgba(139,92,246,0.4)"
            : "rgba(255,255,255,0.08)",
          color: active ? "#c4b5fd" : "#6b7280",
        }}
      >
        {count}
      </span>
    )}
  </button>
);

const SourceCard = ({
  source,
  selected,
  onSelect,
}: {
  source: CaptureSource;
  selected: boolean;
  onSelect: () => void;
}) => (
  <button
    onClick={onSelect}
    className="group relative flex flex-col gap-2 rounded-xl overflow-hidden text-left transition-all duration-150 focus:outline-none"
    style={{
      background: selected
        ? "linear-gradient(135deg, rgba(139,92,246,0.2) 0%, rgba(99,60,220,0.15) 100%)"
        : "rgba(255,255,255,0.04)",
      border: selected
        ? "1.5px solid rgba(139,92,246,0.6)"
        : "1.5px solid rgba(255,255,255,0.08)",
      boxShadow: selected
        ? "0 0 20px rgba(139,92,246,0.2), inset 0 1px 0 rgba(255,255,255,0.06)"
        : "none",
    }}
  >
    {/* Thumbnail */}
    <div
      className="relative w-full overflow-hidden"
      style={{ aspectRatio: "16/10", background: "#0d0b1e" }}
    >
      {source.thumbnailDataUrl ? (
        <img
          src={source.thumbnailDataUrl}
          alt={source.name}
          className="w-full h-full object-cover"
          draggable={false}
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center">
          {source.type === "screen" ? (
            <Monitor className="h-10 w-10 text-white/20" />
          ) : (
            <AppWindow className="h-10 w-10 text-white/20" />
          )}
        </div>
      )}

      {/* Selected overlay checkmark */}
      {selected && (
        <div className="absolute inset-0 flex items-center justify-center bg-violet-900/30">
          <div className="rounded-full bg-violet-500 p-1">
            <CheckCircle2 className="h-5 w-5 text-white" />
          </div>
        </div>
      )}

      {/* Hover overlay */}
      {!selected && (
        <div className="absolute inset-0 bg-violet-500/0 group-hover:bg-violet-500/10 transition-colors duration-150" />
      )}
    </div>

    {/* Label */}
    <div className="px-3 pb-3 flex items-center gap-2 min-w-0">
      {source.appIconDataUrl ? (
        <img
          src={source.appIconDataUrl}
          alt=""
          className="w-4 h-4 object-contain shrink-0"
        />
      ) : source.type === "screen" ? (
        <Monitor className="h-3.5 w-3.5 shrink-0 text-violet-400" />
      ) : (
        <AppWindow className="h-3.5 w-3.5 shrink-0 text-white/40" />
      )}
      <span className="text-xs font-medium text-white/80 truncate">{source.name}</span>
    </div>
  </button>
);

const SourcePickerModal = ({
  open,
  onConfirm,
  onClose,
  presentation = "modal",
}: SourcePickerModalProps) => {
  const [sources, setSources] = useState<CaptureSource[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"screen" | "window">("screen");
  const overlayRef = useRef<HTMLDivElement>(null);

  const fetchSources = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await nativeBridge.getAllSources();
      setSources(list);
      // Pre-select the first screen
      const firstScreen = list.find((s) => s.type === "screen");
      if (firstScreen) setSelectedId(firstScreen.id);
    } catch (e) {
      console.error("[SourcePickerModal] Failed to load sources:", e);
      setError("Could not load sources. Make sure you're running inside Electron.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      fetchSources();
    }
  }, [open, fetchSources]);

  // Close on overlay click
  const handleOverlayClick = (e: React.MouseEvent) => {
    if (e.target === overlayRef.current) onClose();
  };

  // Close on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && open) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const screens = sources.filter((s) => s.type === "screen");
  const windows = sources.filter((s) => s.type === "window");
  const displayed = activeTab === "screen" ? screens : windows;
  const selected = sources.find((s) => s.id === selectedId) ?? null;

  const handleConfirm = () => {
    if (!selected) return;
    onConfirm(selected);
  };

  const contentTree = (
    <div
      className="relative w-full rounded-2xl overflow-hidden flex flex-col"
      style={{
        zIndex: presentation === "modal" ? Z_INDEX.modalContent : undefined,
        background:
          "linear-gradient(145deg, rgba(22,18,50,0.99) 0%, rgba(14,11,32,1) 100%)",
        border: "1px solid rgba(139,92,246,0.2)",
        boxShadow:
          "0 32px 80px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.03), inset 0 1px 0 rgba(255,255,255,0.05)",
        maxHeight: presentation === "modal" ? "80vh" : "420px",
      }}
    >
        {/* Header */}
        <div
          className="flex items-center justify-between px-5 py-4 shrink-0"
          style={{ borderBottom: "1px solid rgba(255,255,255,0.06)" }}
        >
          <div>
            <h2 className="text-sm font-semibold text-white">Choose what to share</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Select a screen or window to record
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={fetchSources}
              disabled={loading}
              className="h-7 w-7 rounded-lg flex items-center justify-center text-white/40 hover:text-white/70 hover:bg-white/5 transition-colors"
              title="Refresh sources"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              onClick={onClose}
              className="h-7 w-7 rounded-lg flex items-center justify-center text-white/40 hover:text-white/70 hover:bg-white/5 transition-colors"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div
          className="flex items-center gap-2 px-4 py-3 shrink-0"
          style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}
        >
          <TabButton
            active={activeTab === "screen"}
            icon={<Monitor className="h-3.5 w-3.5" />}
            label="Entire Screen"
            count={screens.length}
            onClick={() => setActiveTab("screen")}
          />
          <TabButton
            active={activeTab === "window"}
            icon={<AppWindow className="h-3.5 w-3.5" />}
            label="Window"
            count={windows.length}
            onClick={() => setActiveTab("window")}
          />
        </div>

        {/* Source grid */}
        <div className="flex-1 overflow-y-auto px-4 py-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-16 gap-3">
              <Loader2 className="h-6 w-6 text-violet-400 animate-spin" />
              <p className="text-sm text-muted-foreground">Loading sources…</p>
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
              <p className="text-sm text-red-400">{error}</p>
              <button
                onClick={fetchSources}
                className="text-xs text-violet-400 hover:text-violet-300 underline"
              >
                Try again
              </button>
            </div>
          ) : displayed.length === 0 ? (
            <div className="flex items-center justify-center py-16">
              <p className="text-sm text-muted-foreground">
                No {activeTab === "screen" ? "screens" : "windows"} found
              </p>
            </div>
          ) : (
            <div
              className="grid gap-3"
              style={{
                gridTemplateColumns:
                  activeTab === "screen"
                    ? "repeat(auto-fill, minmax(220px, 1fr))"
                    : "repeat(auto-fill, minmax(180px, 1fr))",
              }}
            >
              {displayed.map((src) => (
                <SourceCard
                  key={src.id}
                  source={src}
                  selected={selectedId === src.id}
                  onSelect={() => setSelectedId(src.id)}
                />
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-between px-5 py-4 shrink-0"
          style={{ borderTop: "1px solid rgba(255,255,255,0.06)" }}
        >
          <p className="text-xs text-muted-foreground truncate max-w-xs">
            {selected ? (
              <>
                <span className="text-violet-300 font-medium">{selected.name}</span>
                {" "}selected
              </>
            ) : (
              "No source selected"
            )}
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-sm text-white/60 hover:text-white/80 hover:bg-white/5 transition-all"
            >
              Cancel
            </button>
            <button
              onClick={handleConfirm}
              disabled={!selected || loading}
              className="px-5 py-2 rounded-lg text-sm font-semibold text-white transition-all duration-150 disabled:opacity-40 disabled:cursor-not-allowed"
              style={{
                background: selected
                  ? "linear-gradient(135deg, #7c3aed 0%, #4f46e5 100%)"
                  : "rgba(139,92,246,0.2)",
                boxShadow: selected ? "0 0 16px rgba(124,58,237,0.4)" : "none",
              }}
            >
              Share
            </button>
          </div>
        </div>
    </div>
  );

  if (presentation === "attached") {
    return contentTree;
  }

  const modalTree = (
    <div
      ref={overlayRef}
      onClick={handleOverlayClick}
      className="fixed inset-0 flex items-center justify-center"
      style={{
        background: "rgba(0,0,0,0.7)",
        backdropFilter: "blur(8px)",
        zIndex: Z_INDEX.modalBackdrop,
      }}
    >
      <div className="w-full max-w-2xl mx-4">{contentTree}</div>
    </div>
  );

  return createPortal(modalTree, document.body);
};

export default SourcePickerModal;
