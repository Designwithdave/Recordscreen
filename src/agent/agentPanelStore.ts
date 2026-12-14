import { create } from "zustand";

interface AgentPanelState {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
}

/** Whether the AI agent panel is showing. Opened from the top bar, Window menu or Ctrl/Cmd+J. */
export const useAgentPanel = create<AgentPanelState>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
  toggle: () => set((state) => ({ open: !state.open })),
}));
