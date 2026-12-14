import { useRef, useCallback, useState, useEffect } from "react";
import { createSourceManager } from "@/lib/SourceManager";
import { nativeBridge, type CaptureSource, type FloatingToolbarCommand } from "@/lib/nativeBridge";
import { useSceneStore } from "@/state/sceneStore";
import { useToast } from "@/components/ui/use-toast";
import type { Scene } from "@/types/scene";
import type { RegionBounds } from "@/hooks/useHybridRecorder";

export interface UseSourceOrchestratorOptions {
  requestScreenCapture: (sourceId: string) => Promise<MediaStream | null>;
  requestRegionCapture: (bounds: RegionBounds) => Promise<MediaStream | null>;
  isRecordingSession: boolean;
  isPausedSession: boolean;
  beginSourceSwitch: () => void;
  cancelSourceSwitch: () => void;
  replaceScreenSource: (source: CaptureSource) => Promise<boolean>;
  currentSourceName: string;
  onShowSourceOverlay: (name: string) => void;
}

export interface UseSourceOrchestratorReturn {
  showSourcePicker: boolean;
  showSourceChanger: boolean;
  sourceChangeOverlay: { visible: boolean; name: string };
  openSourcePicker: () => void;
  closeSourcePicker: () => void;
  openSourceChanger: () => void;
  closeSourceChanger: () => void;
  handleSourcePickerConfirm: (source: CaptureSource) => Promise<void>;
  handleSourceChangeConfirm: (source: CaptureSource) => Promise<void>;
  handleSourceChangeCancel: () => void;
  handleSelectSceneSource: (sceneId: string) => void;
  handleActivateScene: (scene: Scene) => Promise<void>;
  setPendingSceneSource: (id: string | null) => void;
  getPendingSceneSource: () => string | null;
}

export function useSourceOrchestrator({
  requestScreenCapture,
  requestRegionCapture,
  isRecordingSession,
  isPausedSession,
  beginSourceSwitch,
  cancelSourceSwitch,
  replaceScreenSource,
  currentSourceName,
  onShowSourceOverlay,
}: UseSourceOrchestratorOptions): UseSourceOrchestratorReturn {
  const { toast } = useToast();
  const [showSourcePicker, setShowSourcePicker] = useState(false);
  const [showSourceChanger, setShowSourceChanger] = useState(false);
  const [sourceChangeOverlay, setSourceChangeOverlay] = useState({ visible: false, name: "" });

  const sourceManagerRef = useRef(createSourceManager());
  const pendingSceneSourceRef = useRef<string | null>(null);

  const activateScene = useSceneStore((s) => s.activateScene);
  const updateSceneSource = useSceneStore((s) => s.updateSceneSource);

  // Monitor source availability
  useEffect(() => {
    if (isRecordingSession || isPausedSession) {
      sourceManagerRef.current.startMonitoring();
    } else {
      sourceManagerRef.current.stopMonitoring();
    }
  }, [isRecordingSession, isPausedSession]);

  useEffect(() => {
    const mgr = sourceManagerRef.current;
    const handler = mgr.on((event) => {
      if (event.type === "source-closed") {
        toast({
          title: "Recording Source Closed",
          description: `"${event.source.name}" is no longer available. Choose another source.`,
          variant: "destructive",
        });
      }
    });
    return handler;
  }, [toast]);

  useEffect(() => {
    return () => {
      sourceManagerRef.current.destroy();
    };
  }, []);

  const openSourcePicker = useCallback(() => setShowSourcePicker(true), []);
  const closeSourcePicker = useCallback(() => {
    setShowSourcePicker(false);
  }, []);

  const openSourceChanger = useCallback(() => {
    beginSourceSwitch();
    setShowSourceChanger(true);
  }, [beginSourceSwitch]);

  const closeSourceChanger = useCallback(() => {
    setShowSourceChanger(false);
    cancelSourceSwitch();
  }, [cancelSourceSwitch]);

  const handleSourcePickerConfirm = useCallback(
    async (source: CaptureSource) => {
      if (pendingSceneSourceRef.current) {
        updateSceneSource(pendingSceneSourceRef.current, source.id, source.name);
        pendingSceneSourceRef.current = null;
        setShowSourcePicker(false);
        return;
      }
      // Caller handles the capture + record flow
      setShowSourcePicker(false);
    },
    [updateSceneSource]
  );

  const handleSourceChangeConfirm = useCallback(
    async (source: CaptureSource) => {
      setShowSourceChanger(false);
      const success = await replaceScreenSource(source);
      if (success) {
        sourceManagerRef.current.setCurrentSource(source);
        onShowSourceOverlay(source.name);
      } else {
        toast({
          title: "Source switch failed",
          description: "Could not switch to the selected source. Recording continues.",
        });
      }
    },
    [replaceScreenSource, onShowSourceOverlay, toast]
  );

  const handleSourceChangeCancel = useCallback(() => {
    setShowSourceChanger(false);
    cancelSourceSwitch();
  }, [cancelSourceSwitch]);

  const handleActivateScene = useCallback(
    async (scene: Scene) => {
      if (!scene.sourceId || !scene.sourceAvailable) {
        toast({
          title: "Scene unavailable",
          description: `"${scene.name}" source is no longer available.`,
          variant: "destructive",
        });
        return;
      }

      activateScene(scene.id);

      if (isRecordingSession || isPausedSession) {
        beginSourceSwitch();
        const source: CaptureSource = {
          id: scene.sourceId,
          name: scene.sourceName ?? scene.name,
          type: scene.sourceType,
        };
        const success = await replaceScreenSource(source);
        if (success) {
          sourceManagerRef.current.setCurrentSource(source);
          onShowSourceOverlay(scene.name);
        } else {
          toast({
            title: "Scene switch failed",
            description: "Could not switch to the scene source. Recording continues.",
          });
        }
      }
    },
    [activateScene, beginSourceSwitch, isPausedSession, isRecordingSession, replaceScreenSource, onShowSourceOverlay, toast]
  );

  const handleSelectSceneSource = useCallback((sceneId: string) => {
    pendingSceneSourceRef.current = sceneId;
    setShowSourcePicker(true);
  }, []);

  const setPendingSceneSource = useCallback((id: string | null) => {
    pendingSceneSourceRef.current = id;
  }, []);

  const getPendingSceneSource = useCallback(() => pendingSceneSourceRef.current, []);

  return {
    showSourcePicker,
    showSourceChanger,
    sourceChangeOverlay,
    openSourcePicker,
    closeSourcePicker,
    openSourceChanger,
    closeSourceChanger,
    handleSourcePickerConfirm,
    handleSourceChangeConfirm,
    handleSourceChangeCancel,
    handleSelectSceneSource,
    handleActivateScene,
    setPendingSceneSource,
    getPendingSceneSource,
  };
}
