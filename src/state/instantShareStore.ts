import { create } from "zustand";
import {
  nativeBridge,
  type InstantShareFinishResult,
  type InstantShareStartResult,
  type InstantShareStatus,
} from "@/lib/nativeBridge";

const ENABLED_KEY = "screenrec.instantShare.enabled";

export type InstantSharePhase =
  | "idle"
  | "starting"
  | "live" // uploading while recording
  | "finishing" // recording stopped, sending the tail
  | "ready" // link works
  | "error"
  | "cancelled";

export interface InstantShareSession {
  sessionId: string;
  phase: InstantSharePhase;
  shareUrl: string | null;
  bytesUploaded: number;
  bytesRecorded: number;
  error: string | null;
  linkCopied: boolean;
}

type InstantShareStore = {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  current: InstantShareSession | null;
  begin: (sessionId: string) => void;
  applyStart: (sessionId: string, result: InstantShareStartResult) => void;
  applyStatus: (status: InstantShareStatus) => void;
  markFinishing: (sessionId: string) => void;
  applyFinish: (sessionId: string, result: InstantShareFinishResult) => void;
  dismiss: () => void;
};

function readEnabled(): boolean {
  try {
    return window.localStorage.getItem(ENABLED_KEY) === "1";
  } catch {
    return false;
  }
}

export const useInstantShareStore = create<InstantShareStore>((set, get) => ({
  enabled: typeof window !== "undefined" ? readEnabled() : false,
  setEnabled: (enabled) => {
    try {
      window.localStorage.setItem(ENABLED_KEY, enabled ? "1" : "0");
    } catch {
      // storage unavailable — keep it for this session only
    }
    set({ enabled });
  },
  current: null,
  begin: (sessionId) =>
    set({
      current: {
        sessionId,
        phase: "starting",
        shareUrl: null,
        bytesUploaded: 0,
        bytesRecorded: 0,
        error: null,
        linkCopied: false,
      },
    }),
  applyStart: (sessionId, result) => {
    const current = get().current;
    if (!current || current.sessionId !== sessionId) return;
    set({
      current:
        "shareUrl" in result
          ? { ...current, phase: current.phase === "starting" ? "live" : current.phase, shareUrl: result.shareUrl }
          : { ...current, phase: "error", error: result.error },
    });
  },
  applyStatus: (status) => {
    const current = get().current;
    if (!current || current.sessionId !== status.sessionId) return;
    if (current.phase === "ready" || current.phase === "cancelled") return;
    set({
      current: {
        ...current,
        bytesUploaded: status.bytesUploaded,
        bytesRecorded: status.bytesRecorded,
        shareUrl: status.shareUrl ?? current.shareUrl,
        phase:
          status.state === "error"
            ? "error"
            : current.phase === "starting" && status.state === "uploading"
              ? "live"
              : current.phase,
        error: status.error ?? current.error,
      },
    });
  },
  markFinishing: (sessionId) => {
    const current = get().current;
    if (!current || current.sessionId !== sessionId || current.phase === "error") return;
    set({ current: { ...current, phase: "finishing", linkCopied: Boolean(current.shareUrl) } });
  },
  applyFinish: (sessionId, result) => {
    const current = get().current;
    if (!current || current.sessionId !== sessionId) return;
    set({
      current: "result" in result
        ? {
            ...current,
            phase: "ready",
            shareUrl: result.result.shareUrl,
            bytesUploaded: result.result.sizeBytes,
            bytesRecorded: result.result.sizeBytes,
          }
        : { ...current, phase: "error", error: "error" in result ? result.error : "Upload failed" },
    });
  },
  dismiss: () => set({ current: null }),
}));

let listening = false;

/** Subscribes the store to main-process upload status (once per window). */
export function ensureInstantShareListener(): void {
  if (listening) return;
  listening = true;
  nativeBridge.onInstantShareStatus((status) => {
    useInstantShareStore.getState().applyStatus(status);
  });
}

/** Called by the recorder right after the native session exists. */
export function startInstantShare(sessionId: string): void {
  const store = useInstantShareStore.getState();
  ensureInstantShareListener();
  store.begin(sessionId);
  void nativeBridge
    .instantShareStart({ sessionId })
    .then((result) => useInstantShareStore.getState().applyStart(sessionId, result))
    .catch((error: unknown) =>
      useInstantShareStore.getState().applyStart(sessionId, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      })
    );
}

/** Called by the recorder once the recording file is complete on disk. */
export function finishInstantShare(sessionId: string): void {
  const current = useInstantShareStore.getState().current;
  if (!current || current.sessionId !== sessionId || current.phase === "error") return;
  useInstantShareStore.getState().markFinishing(sessionId);
  void nativeBridge
    .instantShareFinish(sessionId)
    .then((result) => useInstantShareStore.getState().applyFinish(sessionId, result))
    .catch((error: unknown) =>
      useInstantShareStore.getState().applyFinish(sessionId, {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      })
    );
}

export async function cancelInstantShare(): Promise<void> {
  const current = useInstantShareStore.getState().current;
  if (!current) return;
  await nativeBridge.instantShareCancel(current.sessionId);
  useInstantShareStore.setState({ current: { ...current, phase: "cancelled" } });
}
