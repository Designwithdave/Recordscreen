import type { CameraLayoutKind } from "@/lib/cameraLayouts";

/** Small pictogram of each layout, matching the frame it produces. */
export function CameraLayoutGlyph({ kind, size = 18 }: { kind: CameraLayoutKind; size?: number }) {
  const h = Math.round((size * 12) / 18);
  const stroke = "currentColor";
  return (
    <svg width={size} height={h} viewBox="0 0 18 12" aria-hidden="true" className="nle-layout-glyph">
      <rect x="0.75" y="0.75" width="16.5" height="10.5" rx="2" fill="none" stroke={stroke} strokeWidth="1.3" />
      {kind === "camera-full" ? <rect x="2.5" y="2.5" width="13" height="7" rx="1" fill={stroke} opacity="0.85" /> : null}
      {kind === "split" ? (
        <>
          <rect x="2.5" y="2.5" width="7" height="7" rx="1" fill="none" stroke={stroke} strokeWidth="1.1" />
          <rect x="10.5" y="2.5" width="5" height="7" rx="1" fill={stroke} opacity="0.85" />
        </>
      ) : null}
      {kind === "overlay" ? <circle cx="13" cy="7.5" r="2.2" fill={stroke} opacity="0.9" /> : null}
      {kind === "camera-cutout" ? (
        <>
          <circle cx="12.5" cy="5.2" r="1.6" fill={stroke} opacity="0.9" />
          <path d="M9.6 11.25c0-2.2 1.3-3.6 2.9-3.6s2.9 1.4 2.9 3.6" fill={stroke} opacity="0.9" />
        </>
      ) : null}
    </svg>
  );
}
