import { useEffect, useCallback } from "react";
import { usePresentationStore } from "../store";

export function usePresentationKeyboardShortcuts(enabled: boolean) {
  const store = usePresentationStore;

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

    // Escape: Deselect
    if (e.key === "Escape") {
      state.clearSelection();
      state.setActiveTool(null);
      state.setContextMenu(null);
      state.setMarqueeRect(null);
    }

    // Space: Toggle pan mode
    if (e.key === " " && e.type === "keydown") {
      e.preventDefault();
      state.setIsPanning(true);
    }
  }, [enabled, store]);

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
  }, [enabled, store]);

  useEffect(() => {
    window.addEventListener("keydown", handler);
    window.addEventListener("keyup", keyUpHandler);
    return () => {
      window.removeEventListener("keydown", handler);
      window.removeEventListener("keyup", keyUpHandler);
    };
  }, [handler, keyUpHandler]);
}
