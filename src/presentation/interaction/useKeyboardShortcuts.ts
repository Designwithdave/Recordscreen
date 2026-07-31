import { useEffect, useCallback } from "react";
import { usePresentationStore } from "../store";

export interface PresentationKeyboardOptions {
  /** Screen-space center (relative to the stage container) used for zoom shortcuts. */
  getZoomCenter?: () => { x: number; y: number };
}

export function usePresentationKeyboardShortcuts(
  enabled: boolean,
  opts: PresentationKeyboardOptions = {}
) {
  const store = usePresentationStore;
  const getZoomCenter = opts.getZoomCenter;

  const handler = useCallback((e: KeyboardEvent) => {
    if (!enabled) return;
    const target = e.target as HTMLElement;
    if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) return;

    const state = store.getState();
    const { selectedIds } = state;

    const ctrl = e.ctrlKey || e.metaKey;
    const shift = e.shiftKey;
    const alt = e.altKey;

    // Delete
    if (e.key === "Delete" || e.key === "Backspace") {
      if (selectedIds.length > 0) {
        state.removeObjects(selectedIds);
        e.preventDefault();
      }
    }

    // Arrow keys: nudge selection (Shift = 10x)
    if (
      e.key === "ArrowLeft" || e.key === "ArrowRight" ||
      e.key === "ArrowUp" || e.key === "ArrowDown"
    ) {
      if (selectedIds.length > 0) {
        const step = shift ? 0.01 : 0.001;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        state.nudgeSelection(dx, dy);
        e.preventDefault();
      }
    }

    // Ctrl/Cmd + A: Select all
    if (ctrl && e.key === "a") {
      state.selectAll();
      e.preventDefault();
    }

    // Ctrl/Cmd + D: Duplicate
    if (ctrl && !shift && e.key === "d") {
      if (selectedIds.length > 0) {
        state.duplicateObjects(selectedIds);
        e.preventDefault();
      }
    }

    // Ctrl/Cmd + G: Group
    if (ctrl && !shift && e.key === "g") {
      if (selectedIds.length > 1) {
        state.addGroup(selectedIds);
        e.preventDefault();
      }
    }

    // Ctrl/Cmd + Shift + G: Ungroup
    if (ctrl && shift && e.key === "G") {
      const first = state.objects.find((o) => o.id === selectedIds[0]);
      if (first?.groupId) {
        state.ungroup(first.groupId);
        e.preventDefault();
      }
    }

    // Ctrl/Cmd + ]: Bring forward
    if (ctrl && e.key === "]" && !shift) {
      if (selectedIds.length > 0) {
        state.bringForward(selectedIds[0]);
        e.preventDefault();
      }
    }

    // Ctrl/Cmd + [: Send backward
    if (ctrl && e.key === "[" && !shift) {
      if (selectedIds.length > 0) {
        state.sendBackward(selectedIds[0]);
        e.preventDefault();
      }
    }

    // Ctrl/Cmd + Shift + ]: Bring to front
    if (ctrl && shift && e.key === "}") {
      if (selectedIds.length > 0) {
        state.bringToFront(selectedIds[0]);
        e.preventDefault();
      }
    }

    // Ctrl/Cmd + Shift + [: Send to back
    if (ctrl && shift && e.key === "{") {
      if (selectedIds.length > 0) {
        state.sendToBack(selectedIds[0]);
        e.preventDefault();
      }
    }

    // Ctrl/Cmd + C: Copy
    if (ctrl && !shift && e.key === "c") {
      if (selectedIds.length > 0) {
        state.copySelection();
        e.preventDefault();
      }
    }

    // Ctrl/Cmd + V: Paste
    if (ctrl && !shift && e.key === "v") {
      state.pasteObjects();
      e.preventDefault();
    }

    // Ctrl/Cmd + X: Cut
    if (ctrl && !shift && e.key === "x") {
      if (selectedIds.length > 0) {
        state.cutSelection();
        e.preventDefault();
      }
    }

    // Ctrl/Cmd + Z: Undo
    if (ctrl && !shift && e.key === "z") {
      state.undo();
      e.preventDefault();
    }

    // Ctrl/Cmd + Shift + Z: Redo
    if (ctrl && shift && e.key === "Z") {
      state.redo();
      e.preventDefault();
    }

    // Tool shortcuts (only when no modifier key is held)
    if (!ctrl && !alt && !shift) {
      const toolMap: Record<string, Parameters<typeof state.setActiveTool>[0]> = {
        v: null,
        r: "rectangle",
        t: "text",
        a: "arrow",
        b: "blur",
        s: "spotlight",
      };
      const tool = toolMap[e.key.toLowerCase()];
      if (tool !== undefined) {
        state.setActiveTool(tool);
        e.preventDefault();
      }
    }

    // Escape: Deselect
    if (e.key === "Escape") {
      state.clearSelection();
      state.setActiveTool(null);
      state.setContextMenu(null);
      state.setMarqueeRect(null);
    }

    // Zoom: Ctrl/Cmd + + / - / 0
    if (ctrl && (e.key === "=" || e.key === "+" || e.key === "-" || e.key === "_")) {
      const center = getZoomCenter?.() ?? { x: 0, y: 0 };
      const factor = e.key === "=" || e.key === "+" ? 1.2 : 1 / 1.2;
      state.zoomBy(factor, center);
      e.preventDefault();
    }
    if (ctrl && e.key === "0") {
      state.resetView();
      e.preventDefault();
    }

    // Space: Toggle pan mode
    if (e.key === " " && e.type === "keydown") {
      e.preventDefault();
      state.setIsPanning(true);
    }
  }, [enabled, store, getZoomCenter]);

  const keyUpHandler = useCallback((e: KeyboardEvent) => {
    if (e.key === " ") {
      const state = store.getState();
      state.setIsPanning(false);
    }
    // Ctrl/Cmd + L: Lock selection
    if ((e.ctrlKey || e.metaKey) && e.key === "l") {
      const state = store.getState();
      if (state.selectedIds.length > 0) {
        state.lockSelection();
        e.preventDefault();
      }
    }
    // Ctrl/Cmd + H: Hide selection
    if ((e.ctrlKey || e.metaKey) && e.key === "h") {
      const state = store.getState();
      if (state.selectedIds.length > 0) {
        for (const id of state.selectedIds) state.toggleHidden(id);
        e.preventDefault();
      }
    }
  }, [enabled, store, getZoomCenter]);

  useEffect(() => {
    window.addEventListener("keydown", handler);
    window.addEventListener("keyup", keyUpHandler);
    return () => {
      window.removeEventListener("keydown", handler);
      window.removeEventListener("keyup", keyUpHandler);
    };
  }, [handler, keyUpHandler]);
}
