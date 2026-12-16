/**
 * ScreenRecorder — Thin UI Shell (Refactored)
 *
 * RULE: This file only composes UI and delegates to hooks.
 * No recording logic, no IPC, no keyboard handling, no state machines.
 */

import { setRecordingLayout, useRecordingLayoutStore } from "@/state/recordingLayoutStore";
import React, { useState, useCallback, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useNavigate } from "react-router-dom";
import { Loading01Icon } from "hugeicons-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/use-toast";

// Hooks
import { useRecordingSession, type RecordingSessionOptions, type CursorConfigPatch } from "@/hooks/useRecordingSession";
import type { RegionBounds } from "@/hooks/useHybridRecorder";
import { useSourceOrchestrator } from "@/hooks/useSourceOrchestrator";
import { useFloatingSync } from "@/hooks/useFloatingSync";
import { useRecordingHotkeys } from "@/hooks/useRecordingHotkeys";
import { useAppUpdater } from "@/hooks/useAppUpdater";

// Components
import StudioUI from "./StudioUI";
import RecordingSetupPanel from "./recorder/RecordingSetupPanel";
import RecordingStatusCard from "./recorder/RecordingStatusCard";
import RecordingMetadataCard from "./recorder/RecordingMetadataCard";
import RecordingSessionBar from "./recorder/RecordingSessionBar";
import type { RecorderUiState } from "./recorder/RecordingSessionBar";
import RecordingPreviewScreen from "./recorder/RecordingPreviewScreen";
import PreviewWindow from "./recorder/PreviewWindow";
import RecordingStudioWindow from "./recorder/RecordingStudioWindow";
import StudioCenterPanel from "./recorder/StudioCenterPanel";
import StudioOptionsPanel, { type StudioOptionTab } from "./recorder/StudioOptionsPanel";
import StudioRecordBar from "./recorder/StudioRecordBar";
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
import type { Scene } from "@/types/scene";
import {
  loadZoomSettings,
  saveZoomSettings,
  settingsForPreset,
  getZoomPreset,
  type ZoomPresetId,
  type ZoomSettings,
} from "@/lib/zoomSettings";
import { DEFAULT_FRAME_RATE, normalizeFrameRate } from "@/lib/frameRate";
import { nativeBridge, isElectron, type CaptureSource, type FloatingToolbarCommand } from "@/lib/nativeBridge";
import { useSceneStore } from "@/state/sceneStore";
import { useEditorSessionStore } from "@/state/editorSession";
import { attachLiveCaptionsToSession, useLiveCaptionStore } from "@/captions/useLiveCaptions";
import { DEFAULT_CAMERA_KEYFRAME } from "@/lib/cameraKeyframes";
import { CursorDatasetAccessor } from "@/lib/cursorDataset";
import type { ZoomKeyframe } from "@/lib/zoomKeyframes";
import type { CursorSourceMode, CursorPack } from "@/lib/cursorPack";
import type { CursorPreset } from "@/lib/cursorPresets";
import type { CursorSizePreset } from "@/lib/cursorNormalizer";
import { useCaptureSettingsStore } from "@/state/captureSettingsStore";
import { formatDimensions, getContainer } from "@/lib/captureSettings";

/* ── Types ─────────────────────────────────────────────────────────────────── */

type ScreenRecorderProps = {
  mode: AppMode;
  onModeChange: (mode: AppMode) => void;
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

const BLUR_STORAGE_KEY = "screenrec.recorder.backgroundBlur";

export default function ScreenRecorder({
  mode, onModeChange,
}: ScreenRecorderProps) {
  const { toast } = useToast();
  const navigate = useNavigate();
  const createEditorSession = useEditorSessionStore((s) => s.createSession);
  const patchEditorSession = useEditorSessionStore((state) => state.patchSession);
  const hydrateScenes = useSceneStore((s) => s.hydrate);
  const scenes = useSceneStore((s) => s.scenes);

  // ── Capture settings (persisted, single owner) ────────────────────────────
  const captureSettings = useCaptureSettingsStore((s) => s.settings);
  const hydrateCaptureSettings = useCaptureSettingsStore((s) => s.hydrate);
  const applyCapturePreset = useCaptureSettingsStore((s) => s.applyPreset);
  const resetCaptureSettings = useCaptureSettingsStore((s) => s.reset);
  const updateCaptureSetting = useCaptureSettingsStore((s) => s.update);

  // ── Hydrate persisted state on mount ──────────────────────────────────────
  React.useEffect(() => { hydrateScenes(); }, [hydrateScenes]);
  React.useEffect(() => { hydrateCaptureSettings(); }, [hydrateCaptureSettings]);

  // ── Pure UI State ─────────────────────────────────────────────────────────
  const [selectedMic, setSelectedMic] = useState("default");
  const previousMicRef = useRef("default");
  // Remembered across sessions, like the camera layout.
  const [backgroundBlur, setBackgroundBlur] = useState(() => {
    try {
      return localStorage.getItem(BLUR_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });
  React.useEffect(() => {
    try {
      localStorage.setItem(BLUR_STORAGE_KEY, backgroundBlur ? "1" : "0");
    } catch {
      /* storage unavailable */
    }
  }, [backgroundBlur]);
  const [showRegionSelector, setShowRegionSelector] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [sourcePickerInitialType, setSourcePickerInitialType] = useState<"screen" | "window">("screen");
  const [activeStudioTab, setActiveStudioTab] = useState<StudioOptionTab>("cursor");
  const [studioDrawerOpen, setStudioDrawerOpen] = useState(false);
  const openStudioTab = useCallback((tab: StudioOptionTab) => {
    setActiveStudioTab(tab);
    setStudioDrawerOpen(true);
  }, []);
  const [zoomPreset, setZoomPreset] = useState<ZoomPresetId>("balanced");
  const [zoomConfig, setZoomConfig] = useState<ZoomSettings>(() => loadZoomSettings());

  // A preset repopulates the sliders so what the user sees always matches what
  // the generator will do; picking a preset then nudging a slider is the
  // expected flow, and the tuned values win from then on.
  const handleZoomPresetChange = useCallback((next: ZoomPresetId) => {
    setZoomPreset(next);
    const presetSettings = settingsForPreset(next);
    if (presetSettings) {
      setZoomConfig(presetSettings);
      saveZoomSettings(presetSettings);
    }
  }, []);

  const handleZoomConfigChange = useCallback((next: ZoomSettings) => {
    // Touching a slider while "Off" is selected means the user wants zoom, so
    // promote them out of the off state rather than leaving dead controls.
    setZoomPreset((current) => (current === "off" ? "balanced" : current));
    setZoomConfig(next);
    saveZoomSettings(next);
  }, []);

  // ── Cursor theme UI state ─────────────────────────────────────────────────
  // Single owner of cursor config. The session reads these through options and
  // writes back through `onCursorConfigChange` — it keeps no copy of its own,
  // which is what previously left `prepareForRecording` and the pack SVG
  // reading the initial `"system"` / `null` no matter what the user picked.
  const [cursorSourceMode, setCursorSourceMode] = useState<CursorSourceMode>("system");
  const [selectedCursorPackId, setSelectedCursorPackId] = useState<string | null>(null);
  const [cursorPreset, setCursorPreset] = useState<CursorPreset>("normal");
  const [themeCursorScale, setThemeCursorScale] = useState<CursorSizePreset>(1.0);

  const handleCursorConfigChange = useCallback((patch: CursorConfigPatch) => {
    if (patch.cursorSourceMode !== undefined) setCursorSourceMode(patch.cursorSourceMode);
    if (patch.selectedCursorPackId !== undefined) setSelectedCursorPackId(patch.selectedCursorPackId);
    if (patch.cursorPreset !== undefined) setCursorPreset(patch.cursorPreset);
    if (patch.themeCursorScale !== undefined) setThemeCursorScale(patch.themeCursorScale);
  }, []);

  // ── Session options ───────────────────────────────────────────────────────
  const sessionOptions: RecordingSessionOptions = {
    captureSettings,
    selectedMic, backgroundBlur,
    zoomPreset, zoomConfig,
    cursorSourceMode, selectedCursorPackId, cursorPreset,
    themeCursorScale,
    onCursorConfigChange: handleCursorConfigChange,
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
  const liveCaptionsActive = useLiveCaptionStore((state) => state.active);
  const liveCaptionText = useLiveCaptionStore((state) => state.latestText);
  // toggle-mic is owned here (the session hook doesn't hold the mic state).
  // Used by the floating toolbar and the MCP set_microphone tool.
  const sessionToolbarCommand = session.handleFloatingToolbarCommand;
  const handleToolbarCommand = useCallback((command: FloatingToolbarCommand) => {
    if (command.type === "toggle-mic") {
      setSelectedMic((current) => {
        if (current !== "none") {
          previousMicRef.current = current;
          return "none";
        }
        return previousMicRef.current || "default";
      });
      return;
    }
    void sessionToolbarCommand(command);
  }, [sessionToolbarCommand]);

  const recorderCameraLayout = useRecordingLayoutStore((state) => state.layout);
  const floating = useFloatingSync({
    liveCaption: liveCaptionsActive ? liveCaptionText : null,
    cameraLayout: recorderCameraLayout,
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
    onToolbarCommand: handleToolbarCommand,
  });

  // ── Recording Hotkeys ─────────────────────────────────────────────────────
  useRecordingHotkeys({
    onSetCameraLayout: session.isWebcamOn ? setRecordingLayout : undefined,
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
    async (pendingExport = false) => {
      const fr = floating.floatingCompletedRecording;
      if (!fr) return;
      nativeBridge.restoreMainWindow();

      // Floating recordings carry the cursor sidecar path separately from the
      // video payload. Load it before opening the editor so an immediate export
      // has cursor samples available and enables compositing on its first render.
      const cursorDatasetPath = fr.payload.cursorDatasetPath ?? session.cursorDatasetPath;
      let exportCursorDataset = null;
      if (cursorDatasetPath) {
        try {
          exportCursorDataset = await nativeBridge.loadDataset(cursorDatasetPath);
        } catch (error) {
          console.warn("[Export] Could not load floating recording cursor dataset", error);
        }
      }

      const editorSession = createEditorSession({
        recordedVideoUrl: fr.recordedVideoUrl,
        recordedBlob: fr.recordedBlob,
        cameraVideoUrl: null, cameraBlob: null,
        cursorDataset: exportCursorDataset ? new CursorDatasetAccessor(exportCursorDataset) : null,
        exportCursorDataset,
        cursorDatasetPath,
        zoomKeyframes: [], cameraKeyframes: [],
        isNative: session.isNative, captureMode: session.captureMode as any,
        liveSampleCount: 0,
        cursorSourceMode, cursorPackId: selectedCursorPackId,
        cursorSettings: session.cursorSettings,
        pendingExportIntent: pendingExport,
        media: session.nativeSessionId
          ? {
              nativeSessionId: session.nativeSessionId,
              screenFile: "screen.webm",
              cameraFile: null,
              cursorDatasetPath: cursorDatasetPath ?? null,
            }
          : null,
      });
      const liveCaptions = attachLiveCaptionsToSession(editorSession.asset.id);
      if (liveCaptions.length > 0) {
        patchEditorSession(editorSession.asset.id, { liveCaptions, captions: liveCaptions });
      }
      navigate(`/editor/${editorSession.asset.id}`);
    },
    [floating, createEditorSession, patchEditorSession, navigate, session, cursorSourceMode, selectedCursorPackId]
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
      const isSceneSource = sources.getPendingSceneSource() !== null;
      await sources.handleSourcePickerConfirm(source);
      if (isSceneSource) return;
      session.setSelectedScreen(source.id);
      await session.requestScreenCapture(source.id);
    },
    [sources, session]
  );

  const openSourcePickerFor = useCallback((type: "screen" | "window") => {
    setSourcePickerInitialType(type);
    sources.openSourcePicker();
  }, [sources]);

// ── Derived UI state ──────────────────────────────────────────────────────
  const isCountdown = session.recordingState === "countdown";

  /* ── Layout content ─────────────────────────────────────────────────────── */

  const isWorkspaceView =
    !floating.floatingCompletedRecording &&
    session.recordingState !== "preview" &&
    session.recordingState !== "editing";

  // Keeps the switch and the session in step: the session reads
  // `backgroundBlur` when the camera turns on, toggleBlur covers a camera
  // that's already running.
  const handleBlurToggle = useCallback((enabled: boolean) => {
    setBackgroundBlur(enabled);
    session.toggleBlur(enabled);
  }, [session.toggleBlur]);

  // Blur failed to start: put the switch back so it matches the camera.
  React.useEffect(() => {
    if (session.blurError) setBackgroundBlur(false);
  }, [session.blurError]);

  const setupPanel = (
    <RecordingSetupPanel
      selectedScreen={session.selectedScreen}
      selectedMic={selectedMic}
      onMicChange={setSelectedMic}
      isWebcamOn={session.isWebcamOn}
      onWebcamToggle={session.toggleWebcam}
      audioLevel={session.audioLevel}
      onSelectScreen={openSourcePickerFor}
      onSelectRegion={() => setShowRegionSelector(true)}
      screenStream={session.screenStream}
      regionBounds={session.regionBounds as RegionBounds | null}
      isDisabled={session.isLive}
      onActivateScene={sources.handleActivateScene}
      onSelectSceneSource={sources.handleSelectSceneSource}
      isRecording={session.isRecordingSession || session.isPausedSession}
      backgroundBlur={backgroundBlur}
      blurReady={session.segmentationReady}
      onBlurToggle={handleBlurToggle}
      variant="extras"
    />
  );

  const changeSource = () => {
    if (session.isRecordingSession || session.isPausedSession) sources.openSourceChanger();
    else openSourcePickerFor("screen");
  };

  const recordBar = (
    <StudioRecordBar
      selectedScreen={session.selectedScreen}
      hasSource={Boolean(session.screenStream)}
      regionBounds={session.regionBounds as RegionBounds | null}
      onSelectScreen={openSourcePickerFor}
      onSelectRegion={() => setShowRegionSelector(true)}
      onChangeSource={changeSource}
      isWebcamOn={session.isWebcamOn}
      onWebcamToggle={session.toggleWebcam}
      backgroundBlur={backgroundBlur}
      blurReady={session.segmentationReady}
      onBlurToggle={handleBlurToggle}
      selectedMic={selectedMic}
      onMicChange={setSelectedMic}
      audioLevel={session.audioLevel}
      isRecording={session.isRecordingSession}
      isPaused={session.isPausedSession}
      isCountdown={isCountdown}
      isLocked={session.isLive}
      timer={fmtTime(session.elapsedSeconds)}
      onRecord={handleRecord}
      onStop={handleStop}
      onPause={session.pauseRecording}
      onResume={session.resumeRecording}
      onFloating={floating.minimizeToFloating}
      settingsOpen={studioDrawerOpen}
      onToggleSettings={() => setStudioDrawerOpen((open) => !open)}
    />
  );

  const optionsPanel = (
    <StudioOptionsPanel
      activeTab={activeStudioTab}
      onTabChange={setActiveStudioTab}
      cursorSourceMode={cursorSourceMode}
      onCursorSourceModeChange={session.setCursorSourceMode}
      selectedPackId={selectedCursorPackId}
      onSelectPack={session.setSelectedCursorPackId}
      themeCursorScale={themeCursorScale}
      onThemeCursorScaleChange={session.setThemeCursorScale}
      cursorPreset={cursorPreset}
      onCursorPresetChange={setCursorPreset}
      zoomPreset={zoomPreset}
      onZoomPresetChange={handleZoomPresetChange}
      zoomConfig={zoomConfig}
      captureSettings={captureSettings}
      onCaptureSettingChange={updateCaptureSetting}
      captureProfile={session.captureProfile}
      sourceInfo={session.captureSource}
      disabled={session.isLive}
      extraTab={{ id: "recording", label: "Recording", content: setupPanel }}
      onClose={() => setStudioDrawerOpen(false)}
    />
  );

  const centerPanel = (
    <StudioCenterPanel
      screenStream={session.screenStream}
      webcamStream={session.webcamStream}
      webcamOn={session.isWebcamOn}
      recordingStream={session.recordingStream}
      isRecording={session.isRecordingSession}
      isPaused={session.isPausedSession}
      isCountdown={isCountdown}
      countdown={session.countdown}
      recorderUiState={session.recorderUiState as RecorderUiState}
      timer={fmtTime(session.elapsedSeconds)}
      selectedScreen={session.selectedScreen}
      currentSourceName={session.currentSourceName}
      regionBounds={session.regionBounds as RegionBounds | null}
      onSelectScreen={openSourcePickerFor}
      onSelectRegion={() => setShowRegionSelector(true)}
      onRecord={handleRecord}
      recordBar={recordBar}
      onStop={handleStop}
    />
  );

  /* ── Render ────────────────────────────────────────────────────────────── */
  const studioOverlays = (
    <>
      {showRegionSelector && (
        <RegionSelectorOverlay
          onConfirm={handleRegionConfirmed}
          onCancel={() => setShowRegionSelector(false)}
        />
      )}
      <SourcePickerModal
        open={sources.showSourcePicker}
        onConfirm={handleSourcePickerConfirm}
        onClose={sources.closeSourcePicker}
        initialType={sourcePickerInitialType}
      />
      <SourceChangeModal
        open={sources.showSourceChanger}
        currentSourceName={session.currentSourceName}
        onConfirm={sources.handleSourceChangeConfirm}
        onClose={sources.handleSourceChangeCancel}
      />
      <RecordingSourceOverlay
        visible={sources.sourceChangeOverlay.visible}
        sourceName={sources.sourceChangeOverlay.name}
      />
      {session.isSwitchingSource && <SwitchingOverlay />}
      <AdvancedSettingsModal
        open={showSettingsModal}
        onOpenChange={setShowSettingsModal}
        captureSettings={captureSettings}
        onSettingChange={updateCaptureSetting}
        onApplyPreset={applyCapturePreset}
        onResetCaptureSettings={resetCaptureSettings}
        captureProfile={session.captureProfile}
        sourceInfo={session.captureSource}
        backgroundBlur={backgroundBlur}
        isNative={session.isNative}
        features={session.features as any}
        liveSampleCount={session.liveSampleCount}
        captureMode={session.captureMode as any}
        isDisabled={session.isLive}
        zoomConfig={zoomConfig}
        onZoomConfigChange={handleZoomConfigChange}
        onZoomPresetChange={handleZoomPresetChange}
      />
      {updater.updaterState !== "idle" && !updater.hideUpdateCard && (
        <UpdateNotificationCard
          updaterState={updater.updaterState}
          updateProgressPercent={updater.updateProgressPercent}
          updateVersion={updater.updateVersion}
          onHide={updater.handleHideUpdateCard}
          onInstall={updater.handleRestartToInstallUpdate}
        />
      )}
    </>
  );

  const menuBarProps = {
    onStartRecording: handleRecord,
    onPauseRecording: session.pauseRecording,
    onResumeRecording: session.resumeRecording,
    onStopRecording: handleStop,
    isRecording: session.isRecordingSession,
    isPaused: session.isPausedSession,
  };

  if (isWorkspaceView) {
    return (
      <RecordingStudioWindow
        setupPanel={setupPanel}
        centerPanel={centerPanel}
        optionsPanel={optionsPanel}
        overlays={studioOverlays}
        menuBarProps={menuBarProps}
        onOpenSettings={() => setShowSettingsModal(true)}
        isNative={session.isNative}
        recordingState={session.recordingState}
        captureProfile={session.captureProfile}
        zoomPresetLabel={getZoomPreset(zoomPreset).label}
        onSelectOptionTab={openStudioTab}
        drawerOpen={studioDrawerOpen}
        onCloseDrawer={() => setStudioDrawerOpen(false)}
        timer={fmtTime(session.elapsedSeconds)}
      />
    );
  }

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
      layoutProps={{
        fullBleed: true,
        children: (
          <AnimatePresence mode="wait">
            {floating.floatingCompletedRecording ? (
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
                formatLabel={getContainer(session.captureProfile.container).label}
                zoomKeyframes={session.zoomKeyframes as ZoomKeyframe[]}
                resolutionLabel={formatDimensions(
                  session.captureProfile.outputWidth,
                  session.captureProfile.outputHeight
                ) + ` @ ${session.captureProfile.frameRate} fps`}
                onReRecord={handleDiscard}
                onEdit={() => handleOpenEditor(false)}
                onExport={() => handleOpenEditor(true)}
              />
            ) : (
              <LiveWorkspace
                session={session}
                sources={sources}
                floating={floating}
                recorderUiState={session.recorderUiState}
                zoomPreset={zoomPreset}
                onZoomPresetChange={handleZoomPresetChange}
                selectedMic={selectedMic}
                selectedScreen={session.selectedScreen}
                isCountdown={isCountdown}
                onStop={handleStop}
                fmtTime={fmtTime}
                fmtSize={fmtSize}
              />
            )}
          </AnimatePresence>
        ),
        statusBar: (
          <StatusBar
            isNative={session.isNative}
            captureProfile={session.captureProfile}
            features={session.features as any}
            recordingState={session.recordingState}
          />
        ),
        overlays: studioOverlays,
      }}
    />
  );
}

/* ── Sub-components ──────────────────────────────────────────────────────── */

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

function PreviewScreen({ videoUrl, duration, fileSize, sourceLabel, audioLabel, formatLabel, zoomKeyframes, resolutionLabel, onReRecord, onEdit, onExport }: any) {
  return (
    <motion.div key="preview" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -24 }} className="fixed inset-0 z-40 bg-background overflow-y-auto">
      <RecordingPreviewScreen
        recordedVideoUrl={videoUrl}
        duration={duration}
        fileSize={fileSize}
        sourceLabel={sourceLabel}
        audioLabel={audioLabel}
        formatLabel={formatLabel}
        zoomKeyframes={zoomKeyframes}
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

/**
 * LiveWorkspace — shown while a recording session is active. Unlike the idle
 * workspace it spans the whole canvas because the preview is the priority.
 */
function LiveWorkspace({
  session, sources, floating, recorderUiState, zoomPreset, onZoomPresetChange,
  selectedMic, selectedScreen,
  isCountdown, fmtTime: fmtTimeFn, fmtSize: fmtSizeFn, onStop,
}: any) {
  return (
    <motion.div
      key="live-workspace"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="grid gap-3 xl:grid-cols-[260px_minmax(0,1fr)]"
    >
      {/* Left — session info */}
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
          selectedScreen={selectedScreen}
          selectedMic={selectedMic}
          isWebcamOn={session.isWebcamOn}
          captureProfile={session.captureProfile}
isNative={session.isNative}
          regionBounds={session.regionBounds}
        />
        <Button variant="outline" onClick={floating.minimizeToFloating} className="h-8 w-full rounded-xl text-[11px]">
          Minimize to Floating
        </Button>
      </motion.div>

      {/* Right — preview */}
      <div className="mx-auto flex w-full min-w-0 max-w-[960px] flex-col gap-2">
        <RecordingSessionBar
          state={recorderUiState}
          timer={fmtTimeFn(session.elapsedSeconds)}
          onPause={session.pauseRecording}
          onResume={session.resumeRecording}
          onStop={onStop}
          liveSampleCount={session.liveSampleCount}
          isNative={session.isNative}
          onChangeSource={sources.openSourceChanger}
          currentSourceName={session.currentSourceName}
          onActivateScene={sources.handleActivateScene}
        />
        {isCountdown ? (
          <CountdownOverlay countdown={session.countdown} />
        ) : (
          <motion.div key="preview" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="relative">
            <PreviewWindow
              isWebcamOn={session.isWebcamOn}
              screenStream={session.recordingStream ?? session.screenStream}
              webcamStream={session.webcamStream}
              isRecording={session.isRecordingSession}
              isPaused={session.isPausedSession}
              timer={fmtTimeFn(session.elapsedSeconds)}
              sessionState={recorderUiState}
              liveSampleCount={session.liveSampleCount}
            />
          </motion.div>
        )}
      </div>
    </motion.div>
  );
}

