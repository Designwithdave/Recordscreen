export const Z_INDEX = {
  floatingBar: 100,
  /**
   * Free-float PiP. Rendered inside `.composition`, which is its own stacking
   * context (static `translateZ(0)`), so this only has to clear the preview
   * frame's `z-index: 2` — the global value just keeps it unambiguous.
   */
  cameraFreeFloat: 900,
  modalBackdrop: 1000,
  modalContent: 1001,
  dropdown: 1100,
} as const;
