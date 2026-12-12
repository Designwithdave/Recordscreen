export type ExportQualityPreset = "high" | "medium" | "low";

/** Shared CRF values for the export UI and both encoder paths. */
export const EXPORT_QUALITY_CRF: Record<ExportQualityPreset, number> = {
  high: 16,
  medium: 22,
  low: 26,
};
