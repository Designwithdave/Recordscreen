/**
 * SourcePickerModal
 *
 * Shows all available screen/window sources returned by desktopCapturer
 * (or a browser fallback) with thumbnails, grouped into "Screens" and "Windows".
 * The user clicks one to confirm, then the modal fires onConfirm(source).
 */

import React, { useEffect, useRef, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import { ComputerIcon, WindowsNewIcon, RefreshIcon, Cancel01Icon, CheckmarkCircle02Icon, Loading01Icon } from "hugeicons-react";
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
  /** Source category opened by the Studio's separate Screen and Window buttons. */
  initialType?: "screen" | "window";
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
    className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all duration-150 ${
      active
        ? "bg-primary/10 text-primary border border-primary/30 shadow-[0_0_8px_rgba(132,204,22,0.15)]"
        : "text-muted-foreground hover:text-foreground bg-transparent border border-transparent"
    }`}
  >
    {icon}
    {label}
    {count > 0 && (
      <span className={`ml-0.5 text-[10px] px-1.5 py-0.5 rounded-full font-medium ${
        active ? "bg-primary/20 text-primary" : "bg-secondary text-muted-foreground"
      }`}>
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
    className="group relative flex flex-col gap-2 rounded-lg overflow-hidden text-left transition-all duration-150 focus:outline-none border"
    style={{
      background: selected ? "var(--accent)" : "var(--card)",
      borderColor: selected ? "var(--primary)" : "var(--border-color)",
      boxShadow: selected ? "0 0 0 1px var(--primary), 0 4px 12px rgba(132,204,22,0.15)" : "var(--card-shadow)",
    }}
  >
    {/* Thumbnail */}
    <div
      className="relative w-full overflow-hidden"
      style={{ aspectRatio: "16/10", background: "var(--bg-primary)" }}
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
            <ComputerIcon className="h-10 w-10 text-muted-foreground/30" />
          ) : (
            <WindowsNewIcon className="h-10 w-10 text-muted-foreground/30" />
          )}
        </div>
      )}

      {/* Selected overlay checkmark */}
      {selected && (
        <div className="absolute inset-0 flex items-center justify-center bg-primary/15">
          <div className="rounded-full bg-primary p-1">
            <CheckmarkCircle02Icon className="h-5 w-5 text-primary-foreground" />
          </div>
        </div>
      )}

      {/* Hover overlay */}
      {!selected && (
        <div className="absolute inset-0 bg-primary/0 group-hover:bg-primary/5 transition-colors duration-150" />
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
        <ComputerIcon className="h-3.5 w-3.5 shrink-0 text-primary" />
      ) : (
        <WindowsNewIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      )}
      <span className="text-xs font-medium text-foreground truncate">{source.name}</span>
    </div>
  </button>
);

const SourcePickerModal = ({
  open,
  onConfirm,
  onClose,
  presentation = "modal",
  initialType = "screen",
}: SourcePickerModalProps) => {
  const [sources, setSources] = useState<CaptureSource[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"screen" | "window">(initialType);
  const overlayRef = useRef<HTMLDivElement>(null);

  const fetchSources = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await nativeBridge.getAllSources();
      setSources(list);
      // Pre-select a source visible in the category opened by the Studio.
      const firstVisible = list.find((source) => source.type === initialType) ?? list[0];
      if (firstVisible) setSelectedId(firstVisible.id);
    } catch (e) {
      console.error("[SourcePickerModal] Failed to load sources:", e);
      setError("Could not load sources. Make sure you're running inside Electron.");
    } finally {
      setLoading(false);
    }
  }, [initialType]);

  useEffect(() => {
    if (open) {
      setActiveTab(initialType);
      fetchSources();
    }
  }, [open, fetchSources, initialType]);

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
      className="relative w-full rounded-lg overflow-hidden flex flex-col bg-card border border-border"
      style={{
        zIndex: presentation === "modal" ? Z_INDEX.modalContent : undefined,
        boxShadow: "0 24px 48px rgba(0,0,0,0.12), 0 0 0 1px rgba(0,0,0,0.04)",
        maxHeight: presentation === "modal" ? "80vh" : "420px",
      }}
    >
        {/* Header */}
        <div
          className="flex items-center justify-between px-5 py-4 shrink-0"
          style={{ borderBottom: "1px solid var(--border-color)" }}
        >
          <div>
            <h2 className="text-sm font-semibold text-foreground">Choose what to share</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Select a screen or window to record
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={fetchSources}
              disabled={loading}
              className="h-8 w-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
              title="Refresh sources"
            >
              <RefreshIcon className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              onClick={onClose}
              className="h-8 w-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
            >
              <Cancel01Icon className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div
          className="flex items-center gap-2 px-4 py-3 shrink-0"
          style={{ borderBottom: "1px solid var(--border-color)" }}
        >
          <TabButton
            active={activeTab === "screen"}
            icon={<ComputerIcon className="h-3.5 w-3.5" />}
            label="Entire Screen"
            count={screens.length}
            onClick={() => setActiveTab("screen")}
          />
          <TabButton
            active={activeTab === "window"}
            icon={<WindowsNewIcon className="h-3.5 w-3.5" />}
            label="Window"
            count={windows.length}
            onClick={() => setActiveTab("window")}
          />
        </div>

        {/* Source grid */}
        <div className="flex-1 overflow-y-auto px-4 py-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-16 gap-3">
              <Loading01Icon className="h-6 w-6 text-primary animate-spin" />
              <p className="text-sm text-muted-foreground">Loading sources…</p>
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
              <p className="text-sm text-destructive">{error}</p>
              <button
                onClick={fetchSources}
                className="text-xs text-primary hover:underline"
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
          style={{ borderTop: "1px solid var(--border-color)" }}
        >
          <p className="text-xs text-muted-foreground truncate max-w-xs">
            {selected ? (
              <>
                <span className="text-primary font-medium">{selected.name}</span>
                {" "}selected
              </>
            ) : (
              "No source selected"
            )}
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-sm text-muted-foreground hover:text-foreground hover:bg-secondary transition-all"
            >
              Cancel
            </button>
            <button
              onClick={handleConfirm}
              disabled={!selected || loading}
              className="px-5 py-2 rounded-lg text-sm font-semibold bg-primary text-primary-foreground transition-all duration-150 disabled:opacity-40 disabled:cursor-not-allowed hover:brightness-105 shadow-sm"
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
      className="fixed inset-0 flex items-center justify-center bg-black/60 backdrop-blur-md"
      style={{ zIndex: Z_INDEX.modalBackdrop }}
    >
      <div className="w-full max-w-2xl mx-4">{contentTree}</div>
    </div>
  );

  return createPortal(modalTree, document.body);
};

export default SourcePickerModal;
