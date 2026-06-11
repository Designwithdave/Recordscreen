import { motion } from "framer-motion";
import {
  Sparkles,
  Circle,
  Waves,
  Zap,
  Eye,
  Search,
  Minimize,
  ArrowRight,
} from "lucide-react";
import { cn } from "@/lib/utils";

const CARD = "rounded-2xl border border-white/8 bg-white/[0.04] p-4 backdrop-blur-sm";

const effectCategories = [
  {
    label: "Cursor Effects",
    items: [
      { name: "Click Ripple", description: "Ripple animation on click", icon: Waves, available: true },
      { name: "Cursor Glow", description: "Subtle glow behind cursor", icon: Circle, available: false },
      { name: "Pulse Animation", description: "Pulsing cursor on idle", icon: Zap, available: false },
    ],
  },
  {
    label: "Focus Effects",
    items: [
      { name: "Spotlight", description: "Darken area around cursor", icon: Eye, available: false },
      { name: "Magnifier", description: "Zoom lens effect", icon: Search, available: false },
    ],
  },
  {
    label: "Presentation Effects",
    items: [
      { name: "Cursor Trail", description: "Fading trail behind cursor", icon: Minimize, available: false },
      { name: "Zoom Follow", description: "Auto-zoom follows cursor", icon: ArrowRight, available: false },
      { name: "Focus Ring", description: "Highlight ring around cursor", icon: Circle, available: false },
    ],
  },
];

export default function EffectsWorkspace() {
  return (
    <div className="space-y-4">
      <div className={cn(CARD, "text-center py-10")}>
        <Sparkles className="h-10 w-10 text-white/10 mx-auto mb-3" />
        <p className="text-sm text-white/40 font-medium">Effects &amp; Enhancements</p>
        <p className="text-xs text-white/25 mt-1 max-w-md mx-auto">
          Visual effects to make your recordings more engaging and professional.
        </p>
      </div>

      {effectCategories.map((cat) => (
        <div key={cat.label}>
          <p className="text-[11px] uppercase tracking-[0.22em] text-white/45 mb-2">{cat.label}</p>
          <div className={CARD + " space-y-2"}>
            {cat.items.map((item) => (
              <motion.div
                key={item.name}
                whileHover={{ scale: 1.01 }}
                className={cn(
                  "flex items-center gap-3 rounded-xl p-3 transition-all",
                  item.available
                    ? "bg-white/[0.03] border border-white/8 cursor-pointer hover:border-white/15"
                    : "bg-transparent border border-white/[0.03] opacity-40"
                )}
              >
                <div className="h-8 w-8 rounded-lg bg-white/[0.05] border border-white/8 flex items-center justify-center shrink-0">
                  <item.icon className={cn("h-4 w-4", item.available ? "text-white/40" : "text-white/20")} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-medium text-white/70">{item.name}</p>
                  <p className="text-[10px] text-white/35">{item.description}</p>
                </div>
                {!item.available && (
                  <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-white/[0.04] text-white/20 border border-white/5 shrink-0">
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
