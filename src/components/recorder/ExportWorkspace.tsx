import { motion } from "framer-motion";
import { Download01Icon, Film01Icon, DashboardSpeed01Icon, FolderOpenIcon, CloudIcon, HardDriveIcon } from "hugeicons-react";
import { cn } from "@/lib/utils";

const CARD = "rounded-2xl border border-border/8 bg-secondary p-4 backdrop-blur-sm";

const exportSettings = [
  {
    section: "Video Output",
    items: [
      { label: "Resolution", value: "1920 × 1080 (1080p)" },
      { label: "Frame Rate", value: "30 fps" },
      { label: "Codec", value: "H.264" },
      { label: "Bitrate", value: "8 Mbps (Auto)" },
    ],
  },
  {
    section: "Export Destination",
    items: [
      { label: "Export Folder", value: "~/Videos/ScreenRec" },
    ],
  },
];

const cloudServices = [
  { name: "Google Drive", icon: CloudIcon, available: false },
  { name: "Dropbox", icon: CloudIcon, available: false },
  { name: "OneDrive", icon: CloudIcon, available: false },
];

export default function ExportWorkspace() {
  return (
    <div className="space-y-4">
      <div className={cn(CARD, "text-center py-10")}>
        <Download01Icon className="h-10 w-10 text-foreground/10 mx-auto mb-3" />
        <p className="text-sm text-foreground/40 font-medium">Export Settings</p>
        <p className="text-xs text-foreground/25 mt-1 max-w-md mx-auto">
          Configure how your recordings are saved and shared.
        </p>
      </div>

      {exportSettings.map((section) => (
        <div key={section.section}>
          <p className="text-[11px] uppercase tracking-[0.22em] text-foreground/45 mb-2">{section.section}</p>
          <div className={CARD + " space-y-2"}>
            {section.items.map((item) => (
              <motion.div
                key={item.label}
                whileHover={{ scale: 1.01 }}
                className="flex items-center justify-between rounded-xl p-3 bg-secondary border border-border/8"
              >
                <div className="flex items-center gap-2.5">
                  {item.label === "Resolution" && <Film01Icon className="h-4 w-4 text-foreground/30" />}
                  {item.label === "Frame Rate" && <DashboardSpeed01Icon className="h-4 w-4 text-foreground/30" />}
                  {item.label === "Export Folder" && <FolderOpenIcon className="h-4 w-4 text-foreground/30" />}
                  {!["Resolution", "Frame Rate", "Export Folder"].includes(item.label) && (
                    <HardDriveIcon className="h-4 w-4 text-foreground/30" />
                  )}
                  <span className="text-xs text-foreground/55">{item.label}</span>
                </div>
                <span className="text-xs text-foreground/80 font-medium">{item.value}</span>
              </motion.div>
            ))}
          </div>
        </div>
      ))}

      {/* CloudIcon Export */}
      <div>
        <p className="text-[11px] uppercase tracking-[0.22em] text-foreground/45 mb-2">CloudIcon Export</p>
        <div className={CARD}>
          <div className="grid grid-cols-3 gap-2">
            {cloudServices.map((svc) => (
              <motion.div
                key={svc.name}
                whileHover={{ scale: 1.02 }}
                className={cn(
                  "flex flex-col items-center gap-2 p-3 rounded-xl border transition-all",
                  svc.available
                    ? "border-border/8 bg-secondary cursor-pointer hover:bg-accent"
                    : "border-border/[0.04] bg-transparent opacity-35"
                )}
              >
                <svc.icon className="h-5 w-5 text-foreground/25" />
                <span className="text-[10px] text-foreground/35">{svc.name}</span>
                {!svc.available && (
                  <span className="text-[8px] text-foreground/15">Soon</span>
                )}
              </motion.div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
