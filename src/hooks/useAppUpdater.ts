import { useState, useCallback, useEffect } from "react";
import { nativeBridge } from "@/lib/nativeBridge";
import { useToast } from "@/components/ui/use-toast";

export type UpdaterState = "idle" | "downloading" | "ready";

export interface UseAppUpdaterReturn {
  updaterState: UpdaterState;
  updateProgressPercent: number;
  updateVersion: string | null;
  hideUpdateCard: boolean;
  handleHideUpdateCard: () => void;
  handleRestartToInstallUpdate: () => Promise<void>;
}

export function useAppUpdater(): UseAppUpdaterReturn {
  const { toast } = useToast();
  const [updaterState, setUpdaterState] = useState<UpdaterState>("idle");
  const [updateProgressPercent, setUpdateProgressPercent] = useState(0);
  const [updateVersion, setUpdateVersion] = useState<string | null>(null);
  const [hideUpdateCard, setHideUpdateCard] = useState(false);

  useEffect(() => {
    const onAvailable = (payload: { version: string }) => {
      setUpdateVersion(payload.version);
      setUpdaterState("downloading");
      setUpdateProgressPercent(0);
      setHideUpdateCard(false);
    };
    const onProgress = (payload: { percent: number }) => {
      setUpdaterState("downloading");
      setUpdateProgressPercent(Number.isFinite(payload.percent) ? Math.max(0, Math.min(100, payload.percent)) : 0);
    };
    const onDownloaded = (payload: { version: string }) => {
      setUpdateVersion(payload.version);
      setUpdaterState("ready");
      setUpdateProgressPercent(100);
      setHideUpdateCard(false);
    };
    const onError = (payload: { message: string }) => {
      setUpdaterState("idle");
      toast({ title: "Update check failed", description: payload.message });
    };

    nativeBridge.onUpdateAvailable(onAvailable);
    nativeBridge.onUpdateProgress(onProgress);
    nativeBridge.onUpdateDownloaded(onDownloaded);
    nativeBridge.onUpdateError(onError);

    return () => {
      nativeBridge.offUpdateAvailable(onAvailable);
      nativeBridge.offUpdateProgress(onProgress);
      nativeBridge.offUpdateDownloaded(onDownloaded);
      nativeBridge.offUpdateError(onError);
    };
  }, [toast]);

  const handleRestartToInstallUpdate = useCallback(async () => {
    const result = await nativeBridge.restartToInstallUpdate();
    if (!result.ok) {
      toast({ title: "Update install unavailable", description: result.reason ?? "Could not start update installation." });
    }
  }, [toast]);

  const handleHideUpdateCard = useCallback(() => setHideUpdateCard(true), []);

  return {
    updaterState,
    updateProgressPercent,
    updateVersion,
    hideUpdateCard,
    handleHideUpdateCard,
    handleRestartToInstallUpdate,
  };
}
