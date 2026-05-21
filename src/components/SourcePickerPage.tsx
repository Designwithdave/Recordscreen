import { useCallback } from "react";
import SourcePickerModal from "./recorder/SourcePickerModal";
import { nativeBridge, type CaptureSource } from "@/lib/nativeBridge";

export default function SourcePickerPage() {
  const handleConfirm = useCallback(async (source: CaptureSource) => {
    await nativeBridge.confirmSourcePickerSelection(source);
  }, []);

  const handleClose = useCallback(async () => {
    await nativeBridge.confirmSourcePickerSelection(null);
  }, []);

  return <SourcePickerModal open onConfirm={handleConfirm} onClose={() => void handleClose()} />;
}

