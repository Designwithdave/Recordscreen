/**
 * RegionSelectorOverlay
 *
 * A full-screen overlay rendered inside the React app that lets the user
 * drag-select a rectangular region of the screen.
 *
 * The overlay is composited at the top of the React tree via a portal so it
 * covers everything. It shows:
 *   - A semi-transparent dark backdrop
 *   - A live selection rectangle (clear "hole" with bright border + corner handles)
 *   - Dimension readout while dragging
 *   - Confirm / Cancel actions
 *
 * Usage:
 *   <RegionSelectorOverlay
 *     onConfirm={(bounds) => { ... }}
 *     onCancel={() => { ... }}
 *   />
 *
 * `bounds` is in CSS pixels relative to the top-left of the viewport.
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Tick01Icon, Cancel01Icon } from "hugeicons-react";

export interface RegionBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Props {
  onConfirm: (bounds: RegionBounds) => void;
  onCancel: () => void;
}

type Phase = "idle" | "dragging" | "confirming";

interface DragState {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

/** Normalise raw drag coords into a valid top-left + size rect. */
function normaliseDrag(d: DragState): RegionBounds {
  const x = Math.min(d.startX, d.endX);
  const y = Math.min(d.startY, d.endY);
  const width = Math.abs(d.endX - d.startX);
  const height = Math.abs(d.endY - d.startY);
  return { x, y, width, height };
}

const MIN_SIZE = 40; // px — ignore tiny accidental drags

const RegionSelectorOverlay: React.FC<Props> = ({ onConfirm, onCancel }) => {
  const [phase, setPhase] = useState<Phase>("idle");
  const [drag, setDrag] = useState<DragState>({ startX: 0, startY: 0, endX: 0, endY: 0 });
  const overlayRef = useRef<HTMLDivElement>(null);

  // ── Mouse handlers ─────────────────────────────────────────────────────────

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    setDrag({ startX: x, startY: y, endX: x, endY: y });
    setPhase("dragging");
  }, []);

  const handleMouseMove = useCallback(
    (e: MouseEvent) => {
      if (phase !== "dragging") return;
      const rect = overlayRef.current?.getBoundingClientRect();
      if (!rect) return;
      setDrag((d) => ({
        ...d,
        endX: e.clientX - rect.left,
        endY: e.clientY - rect.top,
      }));
    },
    [phase]
  );

  const handleMouseUp = useCallback(
    (e: MouseEvent) => {
      if (phase !== "dragging") return;
      const rect = overlayRef.current?.getBoundingClientRect();
      if (!rect) return;
      const endX = e.clientX - rect.left;
      const endY = e.clientY - rect.top;
      const bounds = normaliseDrag({ ...drag, endX, endY });
      if (bounds.width < MIN_SIZE || bounds.height < MIN_SIZE) {
        // Too small — reset
        setPhase("idle");
        return;
      }
      setDrag((d) => ({ ...d, endX, endY }));
      setPhase("confirming");
    },
    [phase, drag]
  );

  useEffect(() => {
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [handleMouseMove, handleMouseUp]);

  // Escape cancels
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
      if (e.key === "Enter" && phase === "confirming") {
        const bounds = normaliseDrag(drag);
        onConfirm(bounds);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel, onConfirm, phase, drag]);

  // ── Derived geometry ───────────────────────────────────────────────────────

  const bounds = normaliseDrag(drag);
  const hasSelection = phase !== "idle" && bounds.width >= MIN_SIZE && bounds.height >= MIN_SIZE;

  // ── Render ─────────────────────────────────────────────────────────────────

  const overlay = (
    <div
      ref={overlayRef}
      className="fixed inset-0 z-[9999]"
      style={{ cursor: phase === "dragging" ? "crosshair" : "crosshair" }}
      onMouseDown={handleMouseDown}
    >
      {/* Dark scrim */}
      <div className="absolute inset-0 bg-black/60 backdrop-blur-[1px]" />

      {/* Instructions */}
      {phase === "idle" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none select-none">
          <div className="bg-black/70 border border-white/10 rounded-2xl px-6 py-4 text-center space-y-2">
            <p className="text-white text-base font-semibold">Select Recording Region</p>
            <p className="text-white/60 text-sm">Click and drag to select the area you want to record</p>
            <p className="text-white/40 text-xs">Press Esc to cancel</p>
          </div>
        </div>
      )}

      {/* Selection rectangle */}
      {phase !== "idle" && (
        <>
          {/* Clear "hole" — punched through the scrim using mix-blend-mode */}
          <div
            className="absolute pointer-events-none"
            style={{
              left: bounds.x,
              top: bounds.y,
              width: bounds.width,
              height: bounds.height,
              boxShadow: "0 0 0 9999px rgba(0,0,0,0.6)",
              border: "2px solid rgba(163,230,53,0.9)",
              borderRadius: 0,
              background: "transparent",
            }}
          />

          {/* Corner handles */}
          {hasSelection && (
            <>
              {[
                { top: -4, left: -4 },
                { top: -4, right: -4 },
                { bottom: -4, left: -4 },
                { bottom: -4, right: -4 },
              ].map((pos, i) => (
                <div
                  key={i}
                  className="absolute w-3 h-3 bg-lime-400 rounded-sm pointer-events-none"
                  style={{
                    left: pos.left !== undefined ? bounds.x + pos.left : undefined,
                    right: pos.right !== undefined
                      ? undefined
                      : undefined,
                    top: pos.top !== undefined ? bounds.y + pos.top : undefined,
                    bottom: pos.bottom !== undefined ? undefined : undefined,
                    // Correct corner positions
                    ...(i === 0 && { left: bounds.x - 4, top: bounds.y - 4 }),
                    ...(i === 1 && { left: bounds.x + bounds.width - 8, top: bounds.y - 4 }),
                    ...(i === 2 && { left: bounds.x - 4, top: bounds.y + bounds.height - 8 }),
                    ...(i === 3 && { left: bounds.x + bounds.width - 8, top: bounds.y + bounds.height - 8 }),
                  }}
                />
              ))}

              {/* Dimension badge */}
              <div
                className="absolute pointer-events-none bg-black/80 border border-white/10 rounded-md px-2 py-0.5 text-[11px] text-white/80 font-mono select-none"
                style={{
                  left: bounds.x,
                  top: bounds.y + bounds.height + 8,
                }}
              >
                {Math.round(bounds.width)} × {Math.round(bounds.height)}
              </div>
            </>
          )}

          {/* Confirm / Cancel toolbar — show after mouse up */}
          {phase === "confirming" && hasSelection && (
            <div
              className="absolute pointer-events-auto flex items-center gap-2"
              style={{
                left: bounds.x + bounds.width / 2 - 80,
                top: bounds.y + bounds.height + 36,
              }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <button
                onClick={() => onConfirm(normaliseDrag(drag))}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-lime-600 hover:bg-lime-500 text-white text-sm font-medium transition-colors shadow-lg"
              >
                <Tick01Icon className="h-3.5 w-3.5" />
                Record Region
              </button>
              <button
                onClick={() => { setPhase("idle"); }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white/80 text-sm font-medium transition-colors"
              >
                <Cancel01Icon className="h-3.5 w-3.5" />
                Redraw
              </button>
              <button
                onClick={onCancel}
                className="px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/50 text-sm transition-colors"
              >
                Cancel
              </button>
            </div>
          )}
        </>
      )}

      {/* Cancel hint during drag */}
      {phase === "dragging" && (
        <div className="absolute bottom-6 left-1/2 -translate-x-1/2 pointer-events-none select-none">
          <p className="text-white/40 text-xs">Release to confirm • Esc to cancel</p>
        </div>
      )}
    </div>
  );

  return createPortal(overlay, document.body);
};

export default RegionSelectorOverlay;
