/**
 * WindowFrame — decorative chrome around the recorded workspace.
 *
 * The codebase had two window-chrome components, and neither was usable here:
 *
 *   `WindowHeader`     the app's own Electron titlebar. Gated on `isElectron()`,
 *                      so it renders `null` in a browser and can never appear in
 *                      a recording.
 *   `WindowControls`   real OS minimize/maximize/close, wired to `nativeBridge`.
 *                      Its `shape="circle"` variant is implemented but unused —
 *                      the closest thing to traffic lights, hardwired to
 *                      actually closing the window.
 *
 * This one is purely visual and takes no action: the buttons are inert dots with
 * `aria-hidden`, because a recording that shows a close button should not offer
 * it to whoever is watching.
 */

import React from "react";
import { cn } from "@/lib/utils";
import { text } from "@/lib/uiTokens";

export type WindowFrameVariant = "macos" | "browser" | "minimal";

/** Traffic-light colours, dimmed when inactive so the row reads as decoration. */
const TRAFFIC_LIGHTS = [
  { color: "#ff5f57", label: "close" },
  { color: "#febc2e", label: "minimise" },
  { color: "#28c840", label: "maximise" },
] as const;

export interface WindowFrameProps {
  /** The recorded content. */
  children: React.ReactNode;
  variant?: WindowFrameVariant;
  /** Title text in the chrome bar. Omit for an untitled frame. */
  title?: string;
  /** Domain-like subtitle, shown for the `browser` variant. */
  subtitle?: string;
  /** Backdrop behind the frame. Pass `false` to inherit the parent's surface. */
  showBackdrop?: boolean;
  /** Corner radius of the frame in px. */
  radius?: number;
  className?: string;
}

export default function WindowFrame({
  children,
  variant = "macos",
  title,
  subtitle,
  showBackdrop = true,
  radius = 14,
  className,
}: WindowFrameProps) {
  const showLights = variant !== "minimal";

  return (
    <div className={cn("relative isolate flex size-full flex-col", className)}>
      {/*
        Backdrop. A radial wash rather than a flat fill: a flat tint behind a
        drop-shadowed frame reads as a hole, while a wash centred on the frame
        gives the shadow something to sit against.
      */}
      {showBackdrop && (
        <div
          aria-hidden
          className="absolute inset-0 -z-10"
          style={{
            background:
              "radial-gradient(120% 120% at 50% 0%, hsl(var(--muted)) 0%, hsl(var(--background)) 62%)",
          }}
        />
      )}

      <div
        className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
        style={{
          borderRadius: radius,
          // Three separate shadows: a hairline to define the edge, a tight
          // contact shadow where the frame meets the backdrop, and a wide
          // ambient one to lift it. Collapsing these to one `shadow-*` class
          // cannot express the separation.
          boxShadow: [
            "0 0 0 1px var(--preview-card-ring, rgba(28,25,23,0.08))",
            "0 2px 6px rgba(15,23,42,0.08)",
            "0 24px 60px -12px rgba(15,23,42,0.28)",
          ].join(", "),
          backgroundColor: "hsl(var(--card))",
        }}
      >
        {/* Title bar */}
        <div
          className={cn(
            "flex shrink-0 items-center gap-3 border-b border-border/8 px-3",
            variant === "macos" ? "h-9" : "h-8"
          )}
          style={{
            background:
              "linear-gradient(180deg, hsl(var(--card)) 0%, hsl(var(--muted)) 100%)",
          }}
        >
          {showLights && (
            <div className="flex shrink-0 items-center gap-1.5" aria-hidden>
              {TRAFFIC_LIGHTS.map((light) => (
                <span
                  key={light.label}
                  className="h-3 w-3 rounded-full shadow-[inset_0_-1px_1px_rgba(0,0,0,0.15)]"
                  style={{ backgroundColor: light.color }}
                />
              ))}
            </div>
          )}

          {(title || subtitle) && (
            <div className="flex min-w-0 flex-1 items-baseline justify-center gap-2">
              {title && (
                <span className={cn("truncate text-[11px] font-medium", text.secondary)}>
                  {title}
                </span>
              )}
              {subtitle && (
                <span className={cn("truncate text-[10px]", text.muted)}>{subtitle}</span>
              )}
            </div>
          )}

          {/* Balances the traffic lights so the title stays optically centred. */}
          {showLights && <div className="w-[54px] shrink-0" aria-hidden />}
        </div>

        {/* Recorded content */}
        <div className="relative min-h-0 flex-1 overflow-hidden">{children}</div>

        {/* Inner hairline, so content has a crisp edge against the title bar
            instead of bleeding into the frame's rounded corner. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{ boxShadow: `inset 0 0 0 1px var(--preview-card-ring, rgba(28,25,23,0.06))` }}
        />
      </div>
    </div>
  );
}