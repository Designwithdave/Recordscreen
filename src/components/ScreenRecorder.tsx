/**
 * ScreenRecorder — Thin UI Shell (Refactored)
 *
 * RULE: This file only composes UI and delegates to hooks.
 * No recording logic, no IPC, no keyboard handling, no state machines.
 */

import React, { useState, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useNavigate } from "react-router-dom";
import { cn } from "@/lib/utils";
import { Loading01Icon } from "hugeicons-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/use-toast";

// Hooks
import { useRecordingSession, type RecordingSessionOptions } from "@/hooks/useRecordingSession";
import { useSourceOrchestrator } from "@/hooks/useSourceOrchestrator";
import { useFloatingSync } from "@/hooks/useFloatingSync";
import { useRecordingHotkeys } from "@/hooks/useRecordingHotkeys";
import { useAppUpdater } from "@/hooks/useAppUpdater";

// Components
import StudioUI from "./StudioUI";
import RecordingHeader from "./recorder/RecordingHeader";
import RecordingSetupPanel from "./recorder/RecordingSetupPanel";
import RecordingWorkspace from "./recorder/RecordingWorkspace";
import RecordingStatusCard from "./recorder/RecordingStatusCard";
import RecordingMetadataCard from "./recorder/RecordingMetadataCard";
import RecordingSessionBar from "./recorder/RecordingSessionBar";
import RecordingPreviewScreen from "./recorder/RecordingPreviewScreen";
import PreviewWindow from "./recorder/PreviewWindow";
import RegionSelectorOverlay from "./recorder/RegionSelectorOverlay";
import SourcePickerModal from "./recorder/SourcePickerModal";
import SourceChangeModal from "./recorder/SourceChangeModal";
import RecordingSourceOverlay from "./recorder/RecordingSourceOverlay";
import AdvancedSettingsModal from "./recorder/AdvancedSettingsModal";
import UpdateNotificationCard from "./recorder/UpdateNotificationCard";
import ZoomPresetSelector from "./recorder/ZoomPresetSelector";
import StatusBar from "./recorder/StatusBar";

// Types
import type { AppMode } from "@/state/appMode";
import type { DeveloperRecordingConfig } from "@/developer/types";
import type { Scene } from "@/types/scene";
import { DEFAULT_ZOOM_CONFIG, type ZoomPresetId, type ZoomEngineConfig } from "@/zoom-engine";
import { DEFAULT_FRAME_RATE, normalizeFrameRate } from "@/lib/frameRate";
import { nativeBridge, isElectron, type CaptureSource, type FloatingToolbarCommand } from "@/lib/nativeBridge";
import { useSceneStore } from "@/state/sceneStore";
import { useEditorSessionStore } from "@/state/editorSession";
import { DEFAULT_CAMERA_KEYFRAME } from "@/lib/cameraKeyframes";
import type { CursorSourceMode, CursorPack } from "@/lib/cursorPack";
import type { CursorPreset } from "@/lib/cursorPresets";
import type { CursorSizePreset } from "@/lib/cursorNormalizer";

/* ── Types ─────────────────────────────────────────────────────────────────── */

type ScreenRecorderProps = {
  mode: AppMode;
  onModeChange: (mode: AppMode) => void;
  isDeveloperMode?: boolean;
  developerConfig?: DeveloperRecordingConfig | null;
};

/* ── Helpers ───────────────────────────────────────────────────────────────── */

const fmtTime = (s: number) =>
  `${Math.floor(s / 3600).toString().padStart(2, "0")}:${Math.floor((s % 3600) / 60).toString().padStart(2, "0")}:${(s % 60).toString().padStart(2, "0")}`;

const fmtSize = (b: number) => {
  if (b === 0) return "0 KB";
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${(b / (1024 * 1024)).toFixed(1)} MB`;
};

/* ── Component ─────────────────────────────────────────────────────────────── */

export default function ScreenRecorder({
  mode, onModeChange, isDeveloperMode = false, developerConfig,
}: ScreenRecorderProps) {
  const { toast } = useToast();
  const navigate = useNavigate();
  const createEditorSession = useEditorSessionStore((s) => s.createSession);
  const hydrateScenes = useSceneStore((s) => s.hydrate);
  const scenes = useSceneStore((s) => s.scenes);

  // ── Hydrate scenes on mount ───────────────────────────────────────────────
  React.useEffect(() => { hydrateScenes(); }, [hydrateScenes]);

  // ── Pure UI State ─────────────────────────────────────────────────────────
  const [resolution, setResolution] = useState<"1080p" | "4K">("1080p");
  const [frameRate, setFrameRate] = useState(String(DEFAULT_FRAME_RATE));
  const [selectedMic, setSelectedMic] = useState("default");
  const [webcamPosition, setWebcamPosition] = useState<"corner" | "side" | "pip">("corner");
  const [backgroundBlur, setBackgroundBlur] = useState(false);
  const [showRegionSelector, setShowRegionSelector] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [zoomPreset, setZoomPreset] = useState<ZoomPresetId>("auto");
  const [zoomConfig, setZoomConfig] = useState<ZoomEngineConfig>(DEFAULT_ZOOM_CONFIG);

  // ── Cursor theme UI state ─────────────────────────────────────────────────
  const [cursorSourceMode, setCursorSourceMode] = useState<CursorSourceMode>("system");
  const [selectedCursorPackId, setSelectedCursorPackId] = useState<string | null>(null);
  const [cursorPreset, setCursorPreset] = useState<CursorPreset>("normal");
  const [themeCursorScale, setThemeCursorScale] = useState<CursorSizePreset>(1.0);
  const [smoothCursorEnabled, setSmoothCursorEnabled] = useState(true);
  const [smoothingStrength, setSmoothingStrength] = useState(50);

  // ── Session options ───────────────────────────────────────────────────────
  const sessionOptions: RecordingSessionOptions = {
    frameRate, resolution, selectedMic, backgroundBlur, webcamPosition,
    zoomPreset, zoomConfig, isDeveloperMode, developerConfig,
    cursorSourceMode, selectedCursorPackId, cursorPreset,
    themeCursorScale, smoothCursorEnabled, smoothingStrength,
  };

  // ── Recording Session (the brain) ─────────────────────────────────────────
  const session = useRecordingSession(sessionOptions);

  // ── Source Orchestrator ───────────────────────────────────────────────────
  const sources = useSourceOrchestrator({
    requestScreenCapture: session.requestScreenCapture,
    requestRegionCapture: session.requestRegionCapture,
    isRecordingSession: session.isRecordingSession,
    isPausedSession: session.isPausedSession,
    beginSourceSwitch: session.beginSourceSwitch,
    cancelSourceSwitch: session.cancelSourceSwitch,
    replaceScreenSource: session.replaceScreenSource,
    currentSourceName: session.currentSourceName,
    onShowSourceOverlay: (name: string) => {
      sources.sourceChangeOverlay = { visible: true, name };
      setTimeout(() => {
        sources.sourceChangeOverlay = { visible: false, name: "" };
      }, 2000);
    },
  });

  // ── Floating Sync ─────────────────────────────────────────────────────────
  const floating = useFloatingSync({
    mode,
    recordingState: session.recordingState,
    elapsedSeconds: session.elapsedSeconds,
    fileSizeBytes: session.fileSizeBytes,
    screenStream: session.screenStream,
    selectedMic,
    isWebcamOn: session.isWebcamOn,
    regionBounds: session.regionBounds,
    selectedScreen: session.selectedScreen,
    liveSampleCount: session.liveSampleCount,
    formatTime: fmtTime,
    onModeChange,
    onToolbarCommand: session.handleFloatingToolbarCommand,
  });

  // ── Recording Hotkeys ─────────────────────────────────────────────────────
  useRecordingHotkeys({
    scenes,
    isActiveSession: session.isRecordingSession || session.isPausedSession,
    onActivateScene: sources.handleActivateScene,
    onOpenSourceChanger: sources.openSourceChanger,
  });

  // ── App Updater ───────────────────────────────────────────────────────────
  const updater = useAppUpdater();

  // ── Handlers (thin wrappers) ──────────────────────────────────────────────
  const handleRecord = useCallback(() => { void session.startRecording(); }, [session]);

  const handleStop = useCallback(() => { session.stopRecording(); }, [session]);

  const handleDiscard = useCallback(() => {
    session.discard();
    setShowRegionSelector(false);
  }, [session]);

  const handleOpenEditor = useCallback(
    (pendingExport = false) => { session.transitionToEditor(pendingExport); },
    [session]
  );

  const handleOpenFloatingEditor = useCallback(
    (pendingExport = false) => {
      const fr = floating.floatingCompletedRecording;
      if (!fr) return;
      nativeBridge.restoreMainWindow();
      const editorSession = createEditorSession({
        recordedVideoUrl: fr.recordedVideoUrl,
        recordedBlob: fr.recordedBlob,
        cameraVideoUrl: null, cameraBlob: null,
        cursorDataset: null, exportCursorDataset: null,
        zoomKeyframes: [], cameraKeyframes: [],
        isNative: session.isNative, captureMode: session.captureMode as any,
        liveSampleCount: 0,
        cursorSourceMode, cursorPackId: selectedCursorPackId,
        cursorSettings: undefined as any,
        pendingExportIntent: pendingExport,
      });
      navigate(`/editor/${editorSession.asset.id}`);
    },
    [floating, createEditorSession, navigate, session.isNative, session.captureMode]
  );

  const handleRegionConfirmed = useCallback(
    async (bounds: unknown) => {
      setShowRegionSelector(false);
      const stream = await session.requestRegionCapture(bounds as Parameters<typeof session.requestRegionCapture>[0]);
      if (!stream) toast({ title: "Screen selection cancelled", description: "Could not capture the selected region." });
    },
    [session, toast]
  );

  const handleSourcePickerConfirm = useCallback(
    async (source: CaptureSource) => {
      await sources.handleSourcePickerConfirm(source);
      // If recording was pending, capture source and start
      if ((session as any)._pendingRecord) {
        // handled by the session's internal flow
      }
    },
    [sources, session]
  );

  const safeFrameRate = normalizeFrameRate(frameRate);

  // ── Derived UI state ──────────────────────────────────────────────────────
  const isCountdown = session.recordingState === "countdown";

  /* ── Render ────────────────────────────────────────────────────────────── */
  return (
    <StudioUI
      onMinimizeToFloating={floating.minimizeToFloating}
      showMinimizeToFloating={session.recordingState !== "editing"}
      onStartRecording={handleRecord}
      onPauseRecording={session.pauseRecording}
      onResumeRecording={session.resumeRecording}
      onStopRecording={handleStop}
      isRecording={session.isRecordingSession}
      isPaused={session.isPausedSession}
    >
      <div className="h-screen bg-background text-foreground flex flex-col relative overflow-hidden">
        {/* Ambient Background */}
        <AmbientBackground />

        <div className="flex-1 w-full max-w-full mx-auto flex flex-col overflow-y-auto">
          <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 py-3 space-y-3 flex-1">
            <RecordingHeader
              isNative={session.isNative}
              isDeveloperMode={isDeveloperMode}
              recorderUiState={session.recorderUiState as any}
              liveSampleCount={session.liveSampleCount}
              isLiveSession={session.isLive}
            />

            <AnimatePresence mode="wait">
              {session.recordingState === "processing" ? (
                <ProcessingOverlay />
              ) : floating.floatingCompletedRecording ? (
                <PreviewScreen
                  videoUrl={floating.floatingCompletedRecording.recordedVideoUrl}
                  duration={fmtTime(floating.floatingCompletedRecording.payload.durationSeconds)}
                  fileSize={fmtSize(floating.floatingCompletedRecording.payload.fileSizeBytes)}
                  sourceLabel={floating.floatingCompletedRecording.payload.sourceLabel ?? "Screen"}
                  audioLabel={floating.floatingCompletedRecording.payload.audioLabel ?? "Microphone"}
                  resolutionLabel={floating.floatingCompletedRecording.payload.resolutionLabel ?? "1920 x 1080 @ 30 fps"}
                  onReRecord={handleDiscard}
                  onEdit={() => handleOpenFloatingEditor(false)}
                  onExport={() => handleOpenFloatingEditor(true)}
                />
              ) : session.recordingState === "preview" ? (
                <PreviewScreen
                  videoUrl={session.recordedVideoUrl}
                  duration={fmtTime(session.elapsedSeconds)}
                  fileSize={fmtSize(session.fileSizeBytes)}
                  sourceLabel={session.regionBounds ? "Region capture" : `Screen ${session.selectedScreen}`}
                  audioLabel={selectedMic === "none" ? "No audio" : selectedMic}
                  resolutionLabel={`${resolution === "4K" ? "3840 x 2160" : "1920 x 1080"} @ ${safeFrameRate} fps`}
                  onReRecord={handleDiscard}
                  onEdit={() => handleOpenEditor(false)}
                  onExport={() => handleOpenEditor(true)}
                />
              ) : (
                <MainWorkspace
                  session={session}
                  scenes={scenes}
                  sources={sources}
                  floating={floating}
                  isLive={session.isLive}
                  isCountdown={isCountdown}
                  recorderUiState={session.recorderUiState}
                  zoomPreset={zoomPreset}
                  onZoomPresetChange={setZoomPreset}
                  resolution={resolution}
                  onResolutionChange={setResolution}
                  frameRate={frameRate}
                  onFrameRateChange={setFrameRate}
                  webcamPosition={webcamPosition}
                  onWebcamPositionChange={setWebcamPosition}
                  backgroundBlur={backgroundBlur}
                  selectedMic={selectedMic}
                  onSelectedMicChange={setSelectedMic}
                  selectedScreen={session.selectedScreen}
                  safeFrameRate={safeFrameRate}
                  cursorSourceMode={cursorSourceMode}
                  onCursorSourceModeChange={setCursorSourceMode}
                  selectedCursorPackId={selectedCursorPackId}
                  onSelectCursorPack={setSelectedCursorPackId}
                  cursorPreset={cursorPreset}
                  onCursorPresetChange={setCursorPreset}
                  themeCursorScale={themeCursorScale}
                  onThemeCursorScaleChange={setThemeCursorScale}
                  smoothCursorEnabled={smoothCursorEnabled}
                  onSmoothCursorChange={setSmoothCursorEnabled}
                  smoothingStrength={smoothingStrength}
                  onSmoothingStrengthChange={setSmoothingStrength}
                  onRecord={handleRecord}
                  onStop={handleStop}
                  onMinimize={floating.minimizeToFloating}
                  onOpenSettings={() => setShowSettingsModal(true)}
                  onSelectRegion={() => setShowRegionSelector(true)}
                  onOpenSourcePicker={sources.openSourcePicker}
                  onChangeSource={sources.openSourceChanger}
                  onActivateScene={sources.handleActivateScene}
                  onSelectSceneSource={sources.handleSelectSceneSource}
                  fmtTime={fmtTime}
                  fmtSize={fmtSize}
                  isDeveloperMode={isDeveloperMode}
                  handleFloatingToolbarCommand={session.handleFloatingToolbarCommand}
                  handleDiscard={handleDiscard}
                />
              )}
            </AnimatePresence>
          </div>
        </div>

        <StatusBar
          isNative={session.isNative}
          resolution={resolution}
          safeFrameRate={safeFrameRate}
          features={session.features as any}
          recordingState={session.recordingState}
        />
      </div>

      {/* Region Selection Overlay */}
      {showRegionSelector && (
        <RegionSelectorOverlay
          onConfirm={handleRegionConfirmed}
          onCancel={() => setShowRegionSelector(false)}
        />
      )}

      {/* Source Picker Modal */}
      <SourcePickerModal
        open={sources.showSourcePicker}
        onConfirm={handleSourcePickerConfirm}
        onClose={sources.closeSourcePicker}
      />

      {/* Source Change Modal */}
      <SourceChangeModal
        open={sources.showSourceChanger}
        currentSourceName={session.currentSourceName}
        onConfirm={sources.handleSourceChangeConfirm}
        onClose={sources.handleSourceChangeCancel}
      />

      {/* Source Change Overlay */}
      <RecordingSourceOverlay
        visible={sources.sourceChangeOverlay.visible}
        sourceName={sources.sourceChangeOverlay.name}
      />

      {/* Switching Source Overlay */}
      {session.isSwitchingSource && <SwitchingOverlay />}

      {/* Advanced Settings Modal */}
      <AdvancedSettingsModal
        open={showSettingsModal}
        onOpenChange={setShowSettingsModal}
        resolution={resolution}
        onResolutionChange={(v) => setResolution(v as "1080p" | "4K")}
        frameRate={frameRate}
        onFrameRateChange={setFrameRate}
        webcamPosition={webcamPosition}
        onWebcamPositionChange={setWebcamPosition}
        backgroundBlur={backgroundBlur}
        onBlurToggle={session.toggleBlur}
        isNative={session.isNative}
        features={session.features as any}
        liveSampleCount={session.liveSampleCount}
        captureMode={session.captureMode as any}
        isDisabled={session.isLive}
        zoomConfig={zoomConfig}
        onZoomConfigChange={setZoomConfig}
      />

      {/* Update Notification */}
      {updater.updaterState !== "idle" && !updater.hideUpdateCard && (
        <UpdateNotificationCard
          updaterState={updater.updaterState}
          updateProgressPercent={updater.updateProgressPercent}
          updateVersion={updater.updateVersion}
          onHide={updater.handleHideUpdateCard}
          onInstall={updater.handleRestartToInstallUpdate}
        />
      )}
    </StudioUI>
  );
}

/* ── Sub-components ──────────────────────────────────────────────────────── */

function AmbientBackground() {
  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none -z-10">
      <div className="absolute -top-40 -left-40 w-[700px] h-[700px] rounded-full blur-[140px]" style={{ background: "radial-gradient(circle, rgba(139,92,246,0.12) 0%, transparent 70%)" }} />
      <div className="absolute -bottom-40 -right-40 w-[600px] h-[600px] rounded-full blur-[140px]" style={{ background: "radial-gradient(circle, rgba(59,130,246,0.09) 0%, transparent 70%)" }} />
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[900px] h-[500px] rounded-full blur-[180px]" style={{ background: "radial-gradient(ellipse, rgba(109,40,217,0.06) 0%, transparent 70%)" }} />
      <div className="absolute inset-0 opacity-[0.015]" style={{ backgroundImage: "linear-gradient(rgba(255,255,255,0.7) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.7) 1px, transparent 1px)", backgroundSize: "48px 48px" }} />
    </div>
  );
}

function ProcessingOverlay() {
  return (
    <motion.div key="processing" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -24 }} className="flex min-h-[60vh] items-center justify-center">
      <div className="flex flex-col items-center gap-4 rounded-3xl border border-border/8 bg-secondary px-8 py-10 text-center backdrop-blur-xl">
        <Loading01Icon className="h-7 w-7 animate-spin text-foreground/70" />
        <div>
          <p className="text-sm font-semibold uppercase tracking-[0.28em] text-foreground/45">Processing</p>
          <p className="mt-2 text-lg font-medium text-foreground">Finalizing your recording</p>
          <p className="mt-2 max-w-md text-sm text-foreground/55">Saving the capture, generating telemetry, and preparing the preview screen.</p>
        </div>
      </div>
    </motion.div>
  );
}

function PreviewScreen({ videoUrl, duration, fileSize, sourceLabel, audioLabel, resolutionLabel, onReRecord, onEdit, onExport }: any) {
  return (
    <motion.div key="preview" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -24 }} className="fixed inset-0 z-40 bg-background overflow-y-auto">
      <RecordingPreviewScreen
        recordedVideoUrl={videoUrl}
        duration={duration}
        fileSize={fileSize}
        sourceLabel={sourceLabel}
        audioLabel={audioLabel}
        resolutionLabel={resolutionLabel}
        onReRecord={onReRecord}
        onEdit={onEdit}
        onExport={onExport}
        onShare={onExport}
      />
    </motion.div>
  );
}

function SwitchingOverlay() {
  return (
    <div className="fixed inset-0 z-[9998] flex items-center justify-center pointer-events-none">
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-primary/30 bg-background/80 px-6 py-4 backdrop-blur-md shadow-2xl">
        <div className="h-5 w-5 rounded-full border-2 border-primary/40 border-t-primary animate-spin" />
        <p className="text-sm font-semibold text-foreground">Switching Source…</p>
        <p className="text-xs text-muted-foreground">Recording continues — canvas frozen</p>
      </div>
    </div>
  );
}

function MainWorkspace({
  session, scenes, sources, floating, isLive, isCountdown, recorderUiState,
  zoomPreset, onZoomPresetChange, resolution, onResolutionChange,
  frameRate, onFrameRateChange, webcamPosition, onWebcamPositionChange,
  backgroundBlur, selectedMic, onSelectedMicChange, selectedScreen, safeFrameRate,
  cursorSourceMode, onCursorSourceModeChange, selectedCursorPackId,
  onSelectCursorPack, cursorPreset, onCursorPresetChange, themeCursorScale,
  onThemeCursorScaleChange, smoothCursorEnabled, onSmoothCursorChange,
  smoothingStrength, onSmoothingStrengthChange, onRecord, onStop, onMinimize,
  onOpenSettings, onSelectRegion, onOpenSourcePicker, onChangeSource,
  onActivateScene, onSelectSceneSource, fmtTime: fmtTimeFn, fmtSize: fmtSizeFn,
  isDeveloperMode, handleFloatingToolbarCommand, handleDiscard,
}: any) {
  return (
    <motion.div key="workspace" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className={cn("grid gap-3 transition-[grid-template-columns] duration-300", isLive ? "xl:grid-cols-[260px_minmax(0,1fr)]" : "xl:grid-cols-[320px_minmax(0,1fr)]")}>
      {isLive ? (
        <>
          {/* Left Panel — Session Info */}
          <motion.div initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} className="space-y-2">
            <RecordingStatusCard
              recorderUiState={recorderUiState}
              timer={fmtTimeFn(session.elapsedSeconds)}
              liveSampleCount={session.liveSampleCount}
              isNative={session.isNative}
              fileSizeLabel={fmtSizeFn(session.fileSizeBytes)}
              estimateLabel={session.estimatedTotalBytes > 0 ? fmtSizeFn(session.estimatedTotalBytes) : undefined}
              diskLow={session.diskLow}
              autoStopWarning={session.autoStopWarning}
              autoStopReason={session.autoStopReason}
              recorderStalled={session.recorderStalled}
            />
            <ZoomPresetSelector value={zoomPreset} onChange={onZoomPresetChange} />
            <RecordingMetadataCard
              selectedScreen={selectedScreen} selectedMic={selectedMic}
              isWebcamOn={session.isWebcamOn} webcamPosition={session.webcamPosition}
              resolution={resolution} safeFrameRate={safeFrameRate}
              isNative={session.isNative} regionBounds={session.regionBounds}
            />
            <Button variant="outline" onClick={onMinimize} className="w-full h-8 rounded-xl text-[11px]">
              Minimize to Floating
            </Button>
          </motion.div>

          {/* Right Panel — Preview */}
          <div className="flex flex-col min-w-0 gap-2 max-w-[960px] w-full mx-auto">
            <AnimatePresence initial={false}>
              {isLive && (
                <motion.div key="session-bar" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>
                  <RecordingSessionBar
                    state={recorderUiState} timer={fmtTimeFn(session.elapsedSeconds)}
                    onPause={session.pauseRecording} onResume={session.resumeRecording}
                    onStop={onStop} liveSampleCount={session.liveSampleCount}
                    isNative={session.isNative} isDeveloperMode={isDeveloperMode}
                    onMarkIssue={session.getDevSessionData ? () => {} : undefined}
                    onChangeSource={onChangeSource} currentSourceName={session.currentSourceName}
                    onActivateScene={onActivateScene}
                  />
                </motion.div>
              )}
            </AnimatePresence>
            <AnimatePresence mode="wait">
              {isCountdown ? (
                <CountdownOverlay countdown={session.countdown} />
              ) : (
                <motion.div key="preview" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="relative">
                  <PreviewWindow
                    isWebcamOn={session.isWebcamOn} webcamPosition={session.webcamPosition}
                    screenStream={session.recordingStream ?? session.screenStream}
                    webcamStream={session.webcamStream}
                    isRecording={session.isRecordingSession} isPaused={session.isPausedSession}
                    timer={fmtTimeFn(session.elapsedSeconds)}
                    sessionState={recorderUiState} liveSampleCount={session.liveSampleCount}
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </>
      ) : (
        <>
          {/* Left Panel — Setup */}
          <div className="space-y-3">
            <RecordingSetupPanel
              selectedScreen={selectedScreen} onScreenChange={session.setSelectedScreen}
              selectedMic={selectedMic} onMicChange={onSelectedMicChange}
              isWebcamOn={session.isWebcamOn} onWebcamToggle={session.toggleWebcam}
              audioLevel={session.audioLevel} onSelectScreen={onOpenSourcePicker}
              onSelectRegion={onSelectRegion} screenStream={session.screenStream}
              regionBounds={session.regionBounds} backgroundBlur={backgroundBlur}
              onBlurToggle={session.toggleBlur} isBlurReady={session.segmentationReady}
              webcamStream={session.webcamStream} isDisabled={isLive}
              onRecord={onRecord} onMinimizeToFloating={onMinimize}
              onOpenSettings={onOpenSettings} onActivateScene={onActivateScene}
              onSelectSceneSource={onSelectSceneSource}
              isRecording={session.isRecordingSession || session.isPausedSession}
              zoomPreset={zoomPreset} onZoomPresetChange={onZoomPresetChange}
            />
          </div>

          {/* Right Panel — Config Workspace */}
          <div className="flex flex-col min-w-0">
            <RecordingWorkspace
              resolution={resolution} onResolutionChange={(v: any) => onResolutionChange(v as "1080p" | "4K")}
              frameRate={frameRate} onFrameRateChange={onFrameRateChange}
              webcamPosition={webcamPosition} onWebcamPositionChange={onWebcamPositionChange}
              backgroundBlur={backgroundBlur} onBlurToggle={session.toggleBlur}
              isNative={session.isNative} features={session.features as any}
              liveSampleCount={session.liveSampleCount} captureMode={session.captureMode as any}
              isDisabled={isLive} screenStream={session.screenStream}
              webcamStream={session.webcamStream} isWebcamOn={session.isWebcamOn}
              isRecording={session.isRecordingSession} isPaused={session.isPausedSession}
              timer={fmtTimeFn(session.elapsedSeconds)} sessionState={recorderUiState}
              cursorSourceMode={cursorSourceMode} onCursorSourceModeChange={onCursorSourceModeChange}
              selectedCursorPackId={selectedCursorPackId} onSelectCursorPack={onSelectCursorPack}
              cursorPreset={cursorPreset} onCursorPresetChange={onCursorPresetChange}
              themeScale={themeCursorScale} onThemeScaleChange={onThemeCursorScaleChange}
              smoothCursorEnabled={smoothCursorEnabled} onSmoothCursorChange={onSmoothCursorChange}
              smoothingStrength={smoothingStrength} onSmoothingStrengthChange={onSmoothingStrengthChange}
            />
          </div>
        </>
      )}
    </motion.div>
  );
}

function CountdownOverlay({ countdown }: { countdown: number }) {
  return (
    <motion.div key="countdown" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="aspect-video w-full rounded-lg border border-border bg-card shadow-[var(--shadow-lg)] flex items-center justify-center overflow-hidden relative">
      <div className="absolute inset-0 bg-gradient-to-b from-secondary via-background to-secondary" />
      <AnimatePresence mode="wait">
        <motion.div key={countdown} initial={{ scale: 2, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }}
          transition={{ type: "spring", stiffness: 300, damping: 20 }} className="relative z-10 flex flex-col items-center gap-4">
          <div className="flex flex-col items-center gap-6">
            <div className="flex h-24 w-24 items-center justify-center rounded-full bg-primary/10 border border-primary/20">
              <span className="text-[72px] font-black text-primary leading-none tabular-nums">{countdown}</span>
            </div>
            <span className="text-sm font-semibold text-muted-foreground tracking-[0.3em] uppercase">Get ready...</span>
          </div>
        </motion.div>
      </AnimatePresence>
    </motion.div>
  );
}
