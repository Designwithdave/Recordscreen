import type {
  CloudProvider,
  ProviderKind,
  ProviderStatus,
  UploadMetadata,
  UploadResult,
  UploadProgress,
} from "@/services/cloud/CloudProvider";
import { nativeBridge } from "@/lib/nativeBridge";
import { googleAuthService } from "@/services/auth/GoogleAuthService";

export class GoogleDriveProvider implements CloudProvider {
  readonly kind: ProviderKind = "google-drive";
  readonly displayName = "Google Drive";

  private connected = false;

  async connect(): Promise<void> {
    const state = await googleAuthService.connect();
    if (state.status === "connected") {
      this.connected = true;
    } else {
      throw new Error(state.status === "error" ? state.message : "Failed to connect");
    }
  }

  async disconnect(): Promise<void> {
    await googleAuthService.disconnect();
    this.connected = false;
  }

  async upload(
    filePath: string,
    metadata: UploadMetadata,
    onProgress?: (progress: UploadProgress) => void,
    signal?: AbortSignal
  ): Promise<UploadResult> {
    if (!this.connected) {
      throw new Error("Not connected to Google Drive");
    }

    if (signal) {
      signal.addEventListener(
        "abort",
        () => {
          nativeBridge.googleDriveCancelUpload();
        },
        { once: true }
      );
    }

    // Subscribe to progress events from main process
    let unsubscribe: (() => void) | null = null;
    if (onProgress) {
      const handler = (payload: {
        bytesUploaded: number;
        totalBytes: number;
        percentage: number;
        uploadSpeed: number;
        estimatedRemainingMs: number;
      }) => {
        onProgress({
          bytesUploaded: payload.bytesUploaded,
          totalBytes: payload.totalBytes,
          percentage: payload.percentage,
          uploadSpeed: payload.uploadSpeed,
          estimatedRemainingMs: payload.estimatedRemainingMs,
        });
      };
      nativeBridge.onGoogleDriveUploadProgress(handler);
      unsubscribe = () => nativeBridge.offGoogleDriveUploadProgress(handler);
    }

    try {
      const result = await nativeBridge.googleDriveUpload({
        filePath,
        fileName: metadata.fileName,
      });

      if (!result.success) {
        throw new Error(result.error ?? "Upload failed");
      }

      return {
        fileId: result.result!.fileId,
        fileName: result.result!.fileName,
        webViewLink: result.result!.webViewLink,
        webContentLink: result.result!.webContentLink,
        sizeBytes: result.result!.sizeBytes,
        folderId: result.result!.folderId,
      };
    } finally {
      unsubscribe?.();
    }
  }

  async cancelUpload(): Promise<void> {
    await nativeBridge.googleDriveCancelUpload();
  }

  async getStatus(): Promise<ProviderStatus> {
    const state = await googleAuthService.getStatus();
    return {
      provider: "google-drive",
      status: state.status === "error" ? "error" : state.status,
      accountEmail:
        "accountEmail" in state ? state.accountEmail : undefined,
      lastError:
        state.status === "error" ? state.message : undefined,
    };
  }

  isConnected(): boolean {
    return this.connected;
  }
}
