export type ProviderKind = "google-drive" | "dropbox" | "onedrive" | "s3";

export type AuthStatus = "disconnected" | "connecting" | "connected" | "expired" | "refreshing" | "error";

export interface ProviderStatus {
  provider: ProviderKind;
  status: AuthStatus;
  accountEmail?: string;
  displayName?: string;
  lastError?: string;
}

export interface UploadMetadata {
  fileName: string;
  mimeType?: string;
  parentFolderId?: string;
}

export interface UploadResult {
  fileId: string;
  fileName: string;
  webViewLink?: string;
  webContentLink?: string;
  sizeBytes: number;
  folderId: string;
}

export interface UploadProgress {
  bytesUploaded: number;
  totalBytes: number;
  percentage: number;
  uploadSpeed: number;
  estimatedRemainingMs: number;
}

export interface CloudProvider {
  readonly kind: ProviderKind;
  readonly displayName: string;

  connect(): Promise<void>;
  disconnect(): Promise<void>;

  upload(
    filePath: string,
    metadata: UploadMetadata,
    onProgress?: (progress: UploadProgress) => void,
    signal?: AbortSignal
  ): Promise<UploadResult>;

  cancelUpload(): Promise<void>;

  getStatus(): Promise<ProviderStatus>;

  isConnected(): boolean;
}
