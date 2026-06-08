import { create } from "zustand";
import type { AuthStatus, ProviderStatus, UploadProgress, UploadResult } from "@/services/cloud/CloudProvider";

export interface RecentUpload {
  fileName: string;
  driveLink: string;
  fileId: string;
  uploadedAt: number;
  sizeBytes: number;
}

export interface GoogleDriveState {
  status: AuthStatus;
  accountEmail: string | null;
  lastError: string | null;

  uploadProgress: UploadProgress | null;
  uploadResult: UploadResult | null;
  isUploading: boolean;
  uploadError: string | null;

  recentUploads: RecentUpload[];

  setStatus: (status: AuthStatus) => void;
  setAccountEmail: (email: string | null) => void;
  setLastError: (error: string | null) => void;
  setConnected: (email: string) => void;
  setDisconnected: () => void;
  setExpired: () => void;

  startUpload: () => void;
  setUploadProgress: (progress: UploadProgress | null) => void;
  finishUpload: (result: UploadResult) => void;
  setUploadError: (error: string | null) => void;
  cancelUpload: () => void;

  addRecentUpload: (upload: RecentUpload) => void;
}

export const useGoogleDriveStore = create<GoogleDriveState>((set, get) => ({
  status: "disconnected",
  accountEmail: null,
  lastError: null,

  uploadProgress: null,
  uploadResult: null,
  isUploading: false,
  uploadError: null,

  recentUploads: [],

  setStatus: (status) => set({ status }),
  setAccountEmail: (email) => set({ accountEmail: email }),
  setLastError: (error) => set({ lastError: error }),

  setConnected: (email) =>
    set({ status: "connected", accountEmail: email, lastError: null }),

  setDisconnected: () =>
    set({
      status: "disconnected",
      accountEmail: null,
      lastError: null,
    }),

  setExpired: () =>
    set({ status: "expired", lastError: "Session expired. Please reconnect." }),

  startUpload: () =>
    set({
      isUploading: true,
      uploadProgress: null,
      uploadResult: null,
      uploadError: null,
    }),

  setUploadProgress: (progress) => set({ uploadProgress: progress }),

  finishUpload: (result) => {
    set({
      isUploading: false,
      uploadResult: result,
      uploadProgress: null,
      uploadError: null,
    });
    get().addRecentUpload({
      fileName: result.fileName,
      driveLink: result.webViewLink ?? "",
      fileId: result.fileId,
      uploadedAt: Date.now(),
      sizeBytes: result.sizeBytes,
    });
  },

  setUploadError: (error) =>
    set({ isUploading: false, uploadError: error, uploadProgress: null }),

  cancelUpload: () =>
    set({
      isUploading: false,
      uploadProgress: null,
      uploadResult: null,
      uploadError: null,
    }),

  addRecentUpload: (upload) =>
    set((s) => ({
      recentUploads: [upload, ...s.recentUploads].slice(0, 20),
    })),
}));
