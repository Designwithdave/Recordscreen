export const Z_INDEX = {
  floatingBar: 100,
  /**
   * Free-float PiP. Rendered inside `.composition`, which is its own stacking
   * context (static `translateZ(0)`), so this only has to clear the preview
   * frame's `z-index: 2` — the global value just keeps it unambiguous.
   */
  cameraFreeFloat: 900,
  /** The screen-recording card layer inside the preview viewport. */
  previewCardLayer: 10,
  /** Mode toggle + zoom controls overlaid on the preview viewport. */
  previewControls: 20,
  /**
   * Live recording cursor. Sits above the preview video so the user sees a
   * pointer while recording — the recorded stream itself is cursor-free.
   */
  previewCursorOverlay: 30,
  modalBackdrop: 1000,
  modalContent: 1001,
  dropdown: 1100,
} as const;
