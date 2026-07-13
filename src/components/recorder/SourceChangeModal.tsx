import React, { useEffect, useRef, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  ComputerIcon,
  WindowsNewIcon,
  RefreshIcon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Loading01Icon,
} from "hugeicons-react";
import { nativeBridge } from "@/lib/nativeBridge";
import type { CaptureSource } from "@/lib/nativeBridge";
import { Z_INDEX } from "@/lib/zIndex";

interface SourceChangeModalProps {
  open: boolean;
  currentSourceName?: string;
  onConfirm: (source: CaptureSource) => void;
  onClose: () => void;
}

const SourceChangeModal = ({
  open,
  currentSourceName,
  onConfirm,
  onClose,
}: SourceChangeModalProps) => {
  const [sources, setSources] = useState<CaptureSource[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  const fetchSources = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await nativeBridge.getAllSources();
      setSources(list);
    } catch (e) {
      console.error("[SourceChangeModal] Failed to load sources:", e);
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
  const selected = sources.find((s) => s.id === selectedId) ?? null;

  const handleOverlayClick = (e: React.MouseEvent) => {
    if (e.target === overlayRef.current) onClose();
  };

  return createPortal(
    <div
      ref={overlayRef}
      onClick={handleOverlayClick}
      className="fixed inset-0 flex items-center justify-center bg-black/60 backdrop-blur-md"
      style={{ zIndex: Z_INDEX.modalBackdrop }}
    >
      <div
        className="w-full max-w-lg mx-4 rounded-xl overflow-hidden flex flex-col bg-card border border-border"
        style={{
          boxShadow: "0 24px 48px rgba(0,0,0,0.15), 0 0 0 1px rgba(0,0,0,0.05)",
          maxHeight: "80vh",
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-5 py-3 shrink-0"
          style={{ borderBottom: "1px solid var(--border-color)" }}
        >
          <div>
            <h2 className="text-sm font-semibold text-foreground">Change Recording Source</h2>
            {currentSourceName && (
              <p className="text-xs text-muted-foreground mt-0.5">
                Currently recording:{" "}
                <span className="text-primary font-medium">{currentSourceName}</span>
              </p>
            )}
          </div>
          <button
            onClick={onClose}
            className="h-8 w-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
          >
            <Cancel01Icon className="h-4 w-4" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 gap-3">
              <Loading01Icon className="h-6 w-6 text-primary animate-spin" />
              <p className="text-sm text-muted-foreground">Loading available sources...</p>
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center py-12 gap-3 text-center">
              <p className="text-sm text-destructive">{error}</p>
              <button onClick={fetchSources} className="text-xs text-primary hover:underline">
                Try again
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {screens.length > 0 && (
                <div>
                  <p className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground mb-2 px-1">
                    Screens
                  </p>
                  <div className="space-y-1.5">
                    {screens.map((src) => (
                      <SourceRow
                        key={src.id}
                        source={src}
                        selected={selectedId === src.id}
                        isCurrent={currentSourceName === src.name}
                        onSelect={() => setSelectedId(src.id)}
                        onDoubleClick={() => onConfirm(src)}
                      />
                    ))}
                  </div>
                </div>
              )}

              {windows.length > 0 && (
                <div>
                  <p className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground mb-2 px-1 mt-3">
                    Windows
                  </p>
                  <div className="space-y-1.5">
                    {windows.map((src) => (
                      <SourceRow
                        key={src.id}
                        source={src}
                        selected={selectedId === src.id}
                        isCurrent={currentSourceName === src.name}
                        onSelect={() => setSelectedId(src.id)}
                        onDoubleClick={() => onConfirm(src)}
                      />
                    ))}
                  </div>
                </div>
              )}

              {screens.length === 0 && windows.length === 0 && (
                <div className="flex items-center justify-center py-12">
                  <p className="text-sm text-muted-foreground">No sources found</p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-between px-5 py-3 shrink-0"
          style={{ borderTop: "1px solid var(--border-color)" }}
        >
          <div className="flex items-center gap-2">
            <button
              onClick={fetchSources}
              disabled={loading}
              className="h-8 w-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
              title="Refresh sources"
            >
              <RefreshIcon className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-sm text-muted-foreground hover:text-foreground hover:bg-secondary transition-all"
            >
              Cancel
            </button>
            <button
              onClick={() => selected && onConfirm(selected)}
              disabled={!selected || loading}
              className="px-5 py-2 rounded-lg text-sm font-semibold bg-primary text-primary-foreground transition-all duration-150 disabled:opacity-40 disabled:cursor-not-allowed hover:brightness-105 shadow-sm"
            >
              Switch Source
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

const SourceRow = ({
  source,
  selected,
  isCurrent,
  onSelect,
  onDoubleClick,
}: {
  source: CaptureSource;
  selected: boolean;
  isCurrent: boolean;
  onSelect: () => void;
  onDoubleClick: () => void;
}) => (
  <button
    onClick={onSelect}
    onDoubleClick={onDoubleClick}
    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left transition-all duration-150 ${
      selected
        ? "bg-primary/10 border border-primary/30"
        : isCurrent
        ? "bg-emerald-500/10 border border-emerald-500/30"
        : "bg-secondary/50 border border-transparent hover:bg-secondary hover:border-border/20"
    }`}
  >
    <div className="h-8 w-8 rounded-md bg-accent border border-border/8 flex items-center justify-center shrink-0 overflow-hidden">
      {source.appIconDataUrl ? (
        <img src={source.appIconDataUrl} alt="" className="h-5 w-5 object-contain" />
      ) : source.thumbnailDataUrl ? (
        <img src={source.thumbnailDataUrl} alt="" className="h-full w-full object-cover" />
      ) : source.type === "screen" ? (
        <ComputerIcon className="h-4 w-4 text-muted-foreground" />
      ) : (
        <WindowsNewIcon className="h-4 w-4 text-muted-foreground" />
      )}
    </div>

    <div className="flex-1 min-w-0">
      <p className="text-sm font-medium text-foreground truncate">{source.name}</p>
      <p className="text-[10px] text-muted-foreground capitalize">{source.type}</p>
    </div>

    {isCurrent ? (
      <span className="text-[10px] font-semibold text-emerald-400 bg-emerald-500/15 px-2 py-0.5 rounded-full shrink-0">
        CURRENT
      </span>
    ) : selected ? (
      <div className="rounded-full bg-primary shrink-0">
        <CheckmarkCircle02Icon className="h-4 w-4 text-primary-foreground" />
      </div>
    ) : null}
  </button>
);

export default SourceChangeModal;
