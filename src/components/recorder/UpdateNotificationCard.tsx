import { Button } from "@/components/ui/button";

type UpdaterState = "idle" | "downloading" | "ready";

type UpdateNotificationCardProps = {
  updaterState: UpdaterState;
  updateProgressPercent: number;
  updateVersion: string | null;
  onHide: () => void;
  onInstall: () => void;
};

export default function UpdateNotificationCard({
  updaterState,
  updateProgressPercent,
  updateVersion,
  onHide,
  onInstall,
}: UpdateNotificationCardProps) {
  return (
    <div className="fixed bottom-6 right-6 z-[80] w-full max-w-sm">
      <div className="rounded-3xl border border-border/10 bg-card/95 text-foreground p-5 shadow-[0_10px_30px_rgba(0,0,0,0.25)] backdrop-blur-xl">
        {updaterState === "downloading" ? (
          <>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">Update downloading</h2>
                <p className="mt-1 text-sm text-zinc-300">
                  {updateVersion ? `Version ${updateVersion}` : "Preparing update"}{" "}
                  ({Math.round(updateProgressPercent)}%)
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 px-2 text-zinc-300 hover:text-foreground hover:bg-secondary/10"
                onClick={onHide}
              >
                Hide
              </Button>
            </div>
            <div className="mt-4 h-2 w-full rounded-full bg-zinc-700 overflow-hidden">
              <div
                className="h-full bg-emerald-500 transition-all duration-300"
                style={{ width: `${Math.max(4, Math.round(updateProgressPercent))}%` }}
              />
            </div>
            <p className="mt-3 text-xs text-zinc-400">
              You can keep working. The update will install automatically when the app closes.
            </p>
          </>
        ) : (
          <>
            <h2 className="text-base font-semibold">Update ready to install</h2>
            <p className="mt-2 text-sm text-zinc-300">
              {updateVersion ? `Version ${updateVersion} is ready.` : "A new update is ready."} Restart now,
              or keep working and let it install when you quit.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={onHide}>
                Later
              </Button>
              <Button onClick={onInstall}>Restart & Install</Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
