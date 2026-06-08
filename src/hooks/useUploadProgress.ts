import { useState, useRef, useCallback, useEffect } from "react";
import type { UploadProgress } from "@/services/cloud/CloudProvider";

export function useUploadProgress() {
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isComplete, setIsComplete] = useState(false);

  const startRef = useRef<number>(0);
  const lastBytesRef = useRef<number>(0);

  const startUpload = useCallback(() => {
    setIsUploading(true);
    setIsComplete(false);
    setProgress(null);
    startRef.current = Date.now();
    lastBytesRef.current = 0;
  }, []);

  const updateProgress = useCallback((p: UploadProgress) => {
    setProgress(p);
    lastBytesRef.current = p.bytesUploaded;
  }, []);

  const finishUpload = useCallback(() => {
    setIsUploading(false);
    setIsComplete(true);
    setProgress(null);
  }, []);

  const cancelUpload = useCallback(() => {
    setIsUploading(false);
    setProgress(null);
  }, []);

  const getElapsedMs = useCallback(() => {
    return Date.now() - startRef.current;
  }, []);

  return {
    progress,
    isUploading,
    isComplete,
    startUpload,
    updateProgress,
    finishUpload,
    cancelUpload,
    getElapsedMs,
  };
}
