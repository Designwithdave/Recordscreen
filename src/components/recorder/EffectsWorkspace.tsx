import { motion } from "framer-motion";
import { SparklesIcon, CircleIcon, AudioWave01Icon, ZapIcon, EyeIcon, Search01Icon, Minimize01Icon, ArrowRight01Icon } from "hugeicons-react";
import { cn } from "@/lib/utils";

const CARD = "rounded-2xl border border-border/8 bg-secondary p-4 backdrop-blur-sm";

const effectCategories = [
  {
    label: "Cursor Effects",
    items: [
      { name: "Click Ripple", description: "Ripple animation on click", icon: AudioWave01Icon, available: true },
      { name: "Cursor Glow", description: "Subtle glow behind cursor", icon: CircleIcon, available: false },
      { name: "Pulse Animation", description: "Pulsing cursor on idle", icon: ZapIcon, available: false },
    ],
  },
  {
    label: "Focus Effects",
    items: [
      { name: "Spotlight", description: "Darken area around cursor", icon: EyeIcon, available: false },
      { name: "Magnifier", description: "Zoom lens effect", icon: Search01Icon, available: false },
    ],
  },
  {
    label: "Presentation Effects",
    items: [
      { name: "Cursor Trail", description: "Fading trail behind cursor", icon: Minimize01Icon, available: false },
      { name: "Zoom Follow", description: "Auto-zoom follows cursor", icon: ArrowRight01Icon, available: false },
      { name: "Focus Ring", description: "Highlight ring around cursor", icon: CircleIcon, available: false },
    ],
  },
];

export default function EffectsWorkspace() {
  return (
    <div className="space-y-4">
      <div className={cn(CARD, "text-center py-10")}>
        <SparklesIcon className="h-10 w-10 text-foreground/10 mx-auto mb-3" />
        <p className="text-sm text-foreground/40 font-medium">Effects &amp; Enhancements</p>
        <p className="text-xs text-foreground/25 mt-1 max-w-md mx-auto">
          Visual effects to make your recordings more engaging and professional.
        </p>
      </div>

      {effectCategories.map((cat) => (
        <div key={cat.label}>
          <p className="text-[11px] uppercase tracking-[0.22em] text-foreground/45 mb-2">{cat.label}</p>
          <div className={CARD + " space-y-2"}>
            {cat.items.map((item) => (
              <motion.div
                key={item.name}
                whileHover={{ scale: 1.01 }}
                className={cn(
                  "flex items-center gap-3 rounded-xl p-3 transition-all",
                  item.available
                    ? "bg-secondary border border-border/8 cursor-pointer hover:border-border/15"
                    : "bg-transparent border border-border/[0.03] opacity-40"
                )}
              >
                <div className="h-8 w-8 rounded-lg bg-accent border border-border/8 flex items-center justify-center shrink-0">
                  <item.icon className={cn("h-4 w-4", item.available ? "text-foreground/40" : "text-foreground/20")} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-medium text-foreground/70">{item.name}</p>
                  <p className="text-[10px] text-foreground/35">{item.description}</p>
                </div>
                {!item.available && (
                  <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-secondary text-foreground/20 border border-border/5 shrink-0">
                    Soon
                  </span>
                )}
              </motion.div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
