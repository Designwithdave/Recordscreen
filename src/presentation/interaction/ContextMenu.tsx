import React, { useCallback, useEffect, useRef } from "react";
import { usePresentationStore, getSelectedObjects } from "../store";
import type { ContextMenuState } from "../store";

const MENU_ITEMS = [
  { id: "duplicate", label: "Duplicate", shortcut: "Ctrl+D" },
  { id: "copy", label: "Copy", shortcut: "Ctrl+C" },
  { id: "paste", label: "Paste", shortcut: "Ctrl+V" },
  { id: "delete", label: "Delete", shortcut: "Del" },
  { id: "divider-1" },
  { id: "bringForward", label: "Bring Forward", shortcut: "Ctrl+]" },
  { id: "sendBackward", label: "Send Backward", shortcut: "Ctrl+[" },
  { id: "bringToFront", label: "Bring to Front", shortcut: "Ctrl+Shift+]" },
  { id: "sendToBack", label: "Send to Back", shortcut: "Ctrl+Shift+[" },
  { id: "divider-2" },
  { id: "group", label: "Group", shortcut: "Ctrl+G" },
  { id: "ungroup", label: "Ungroup", shortcut: "Ctrl+Shift+G" },
  { id: "divider-3" },
  { id: "lock", label: "Lock", shortcut: "Ctrl+L" },
  { id: "hide", label: "Hide", shortcut: "Ctrl+H" },
] as const;

export const ContextMenu: React.FC = () => {
  const menu = usePresentationStore((s) => s.contextMenu);
  const setContextMenu = usePresentationStore((s) => s.setContextMenu);
  const menuRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => setContextMenu(null), [setContextMenu]);

  useEffect(() => {
    if (!menu) return;
    const handler = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        close();
      }
    };
    const keyHandler = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("pointerdown", handler);
    window.addEventListener("keydown", keyHandler);
    return () => {
      window.removeEventListener("pointerdown", handler);
      window.removeEventListener("keydown", keyHandler);
    };
  }, [menu, close]);

  const handleItem = useCallback((id: string) => {
    const store = usePresentationStore.getState();
    const selectedIds = store.selectedIds;
    const firstObj = store.objects.find((o) => o.id === selectedIds[0]);

    switch (id) {
      case "duplicate": store.duplicateObjects(selectedIds); break;
      case "copy": store.copySelection(); break;
      case "paste": store.pasteObjects(); break;
      case "delete": store.removeObjects(selectedIds); break;
      case "bringForward":
        if (selectedIds.length > 0) store.bringForward(selectedIds[0]);
        break;
      case "sendBackward":
        if (selectedIds.length > 0) store.sendBackward(selectedIds[0]);
        break;
      case "bringToFront":
        if (selectedIds.length > 0) store.bringToFront(selectedIds[0]);
        break;
      case "sendToBack":
        if (selectedIds.length > 0) store.sendToBack(selectedIds[0]);
        break;
      case "group":
        if (selectedIds.length > 1) store.addGroup(selectedIds);
        break;
      case "ungroup":
        if (firstObj?.groupId) store.ungroup(firstObj.groupId);
        break;
      case "lock":
        if (firstObj) store.toggleLock(firstObj.id);
        break;
      case "hide":
        if (firstObj) store.toggleHidden(firstObj.id);
        break;
    }
    close();
  }, [close]);

  if (!menu) return null;

  const hasSelection = usePresentationStore.getState().selectedIds.length > 0;

  return (
    <div
      ref={menuRef}
      className="fixed z-[200] min-w-[180px] rounded-lg border bg-background/95 backdrop-blur-xl shadow-2xl py-1 overflow-hidden"
      style={{ left: menu.x, top: menu.y }}
    >
      {MENU_ITEMS.map((item) => {
        if ("divider" in (item as Record<string, unknown>) || item.id.startsWith("divider")) {
          return <div key={item.id} className="h-px bg-border my-1" />;
        }

        const menuItem = item as { id: string; label: string; shortcut?: string };
        const isDisabled =
          !hasSelection &&
          !["paste"].includes(menuItem.id);

        return (
          <button
            key={menuItem.id}
            className={isDisabled
              ? "flex items-center gap-2 w-full px-3 py-1.5 text-[11px] text-foreground/30 cursor-default"
              : "flex items-center gap-2 w-full px-3 py-1.5 text-[11px] hover:bg-foreground/5 transition-colors cursor-pointer"
            }
            onClick={() => !isDisabled && handleItem(menuItem.id)}
            disabled={isDisabled}
          >
            <span className="flex-1 text-left">{menuItem.label}</span>
            {menuItem.shortcut && (
              <span className="text-[10px] text-foreground/35 font-mono ml-4">
                {menuItem.shortcut}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};
