import { useEffect, useCallback } from "react";
import { useGoogleDriveStore } from "@/state/googleDriveStore";
import { nativeBridge } from "@/lib/nativeBridge";

export function useGoogleDrive() {
  const store = useGoogleDriveStore();

  // Listen for auth status changes from main process.
  // Effects use getState() (stable actions) rather than depending on `store`:
  // `store` is a new object after every update, so depending on it re-ran the
  // effect, re-fetched the status, updated the store again — an endless loop.
  useEffect(() => {
    const store = useGoogleDriveStore.getState();
    const handler = (payload: { status: string; accountEmail: string | null }) => {
      switch (payload.status) {
        case "connected":
          store.setConnected(payload.accountEmail ?? "");
          break;
        case "disconnected":
          store.setDisconnected();
          break;
        case "expired":
          store.setExpired();
          break;
      }
    };

    nativeBridge.onGoogleDriveAuthStatus(handler);

    // Check initial status
    nativeBridge.googleDriveGetStatus().then((result) => {
      if (result.status === "connected" && result.accountEmail) {
        store.setConnected(result.accountEmail);
      } else if (result.status === "expired") {
        store.setExpired();
      }
    });

    return () => {
      nativeBridge.offGoogleDriveAuthStatus(handler);
    };
  }, []);

  // Listen for upload progress
  useEffect(() => {
    const store = useGoogleDriveStore.getState();
    const handler = (payload: {
      bytesUploaded: number;
      totalBytes: number;
      percentage: number;
      uploadSpeed: number;
      estimatedRemainingMs: number;
    }) => {
      store.setUploadProgress(payload);
    };

    nativeBridge.onGoogleDriveUploadProgress(handler);
    return () => {
      nativeBridge.offGoogleDriveUploadProgress(handler);
    };
  }, []);

  const connect = useCallback(async () => {
    store.setStatus("connecting");
    store.setLastError(null);
    try {
      const result = await nativeBridge.googleDriveConnect();
      if (result.success && result.accountEmail) {
        store.setConnected(result.accountEmail);
      } else {
        store.setLastError(result.error ?? "Failed to connect");
        store.setStatus("error");
      }
    } catch (err) {
      store.setLastError(err instanceof Error ? err.message : "Failed to connect");
      store.setStatus("error");
    }
  }, [store]);

  const disconnect = useCallback(async () => {
    try {
      await nativeBridge.googleDriveDisconnect();
      store.setDisconnected();
    } catch (err) {
      store.setLastError(err instanceof Error ? err.message : "Failed to disconnect");
    }
  }, [store]);

  const uploadFile = useCallback(
    async (filePath: string, fileName: string) => {
      store.startUpload();
      try {
        const result = await nativeBridge.googleDriveUpload({ filePath, fileName });
        if (result.success && result.result) {
          store.finishUpload(result.result);
          return result.result;
        } else {
          store.setUploadError(result.error ?? "Upload failed");
          return null;
        }
      } catch (err) {
        store.setUploadError(err instanceof Error ? err.message : "Upload failed");
        return null;
      }
    },
    [store]
  );

  const cancelUpload = useCallback(async () => {
    await nativeBridge.googleDriveCancelUpload();
    store.cancelUpload();
  }, [store]);

  const openInDrive = useCallback(async (fileId: string) => {
    await nativeBridge.googleDriveOpenInDrive(fileId);
  }, []);

  return {
    ...store,
    connect,
    disconnect,
    uploadFile,
    cancelUpload,
    openInDrive,
  };
}
