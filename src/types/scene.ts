export type SceneTransitionType =
  | "none"
  | "fade"
  | "crossfade"
  | "slide-left"
  | "slide-right"
  | "zoom"
  | "dip-to-black";

export type SceneSourceType = "screen" | "window" | "region";

export type SceneAspectRatio = "16:9" | "4:3" | "21:9" | "1:1" | "auto";

export interface SceneCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Scene {
  id: string;
  name: string;
  sourceId: string | null;
  sourceType: SceneSourceType;
  displayId: string | null;
  windowId: string | null;
  applicationName: string | null;
  cameraEnabled: boolean;
  cameraDevice: string | null;
  microphoneEnabled: boolean;
  microphoneDevice: string | null;
  desktopAudioEnabled: boolean;
  cursorVisible: boolean;
  cursorHighlightEnabled: boolean;
  noiseSuppressionEnabled: boolean;
  crop: SceneCrop | null;
  aspectRatio: SceneAspectRatio;
  annotationsEnabled: boolean;
  notesEnabled: boolean;
  order: number;
  shortcut: string | null;
  transitionType: SceneTransitionType;
  transitionDuration: number;
  createdAt: number;
  updatedAt: number;
  thumbnailDataUrl: string | null;
  sourceName: string | null;
  sourceAvailable: boolean;
  [key: string]: unknown;
}

export type ScenePartial = Partial<Omit<Scene, "id" | "createdAt">>;

export interface SceneValidationResult {
  valid: boolean;
  errors: SceneValidationError[];
}

export interface SceneValidationError {
  sceneId: string;
  field: string;
  message: string;
}

export interface SceneTemplate {
  id: string;
  name: string;
  description: string;
  defaults: ScenePartial;
}

export const SCENE_DEFAULTS: Omit<Scene, "id" | "name" | "order" | "createdAt" | "updatedAt"> = {
  sourceId: null,
  sourceType: "screen",
  displayId: null,
  windowId: null,
  applicationName: null,
  cameraEnabled: false,
  cameraDevice: null,
  microphoneEnabled: true,
  microphoneDevice: "default",
  desktopAudioEnabled: false,
  cursorVisible: true,
  cursorHighlightEnabled: false,
  noiseSuppressionEnabled: true,
  crop: null,
  aspectRatio: "16:9",
  annotationsEnabled: true,
  notesEnabled: false,
  shortcut: null,
  transitionType: "fade",
  transitionDuration: 150,
  thumbnailDataUrl: null,
  sourceName: null,
  sourceAvailable: true,
};

export const SCENE_TEMPLATES: SceneTemplate[] = [
  {
    id: "presentation",
    name: "Presentation",
    description: "Slides with camera overlay",
    defaults: {
      cameraEnabled: true,
      microphoneEnabled: true,
      desktopAudioEnabled: false,
      cursorVisible: true,
      annotationsEnabled: true,
      transitionType: "fade",
      transitionDuration: 250,
    },
  },
  {
    id: "coding",
    name: "Coding",
    description: "IDE with microphone",
    defaults: {
      cameraEnabled: false,
      microphoneEnabled: true,
      desktopAudioEnabled: false,
      cursorVisible: true,
      cursorHighlightEnabled: true,
      annotationsEnabled: true,
      transitionType: "crossfade",
      transitionDuration: 150,
    },
  },
  {
    id: "meeting",
    name: "Meeting",
    description: "Camera and screen sharing",
    defaults: {
      cameraEnabled: true,
      microphoneEnabled: true,
      desktopAudioEnabled: true,
      cursorVisible: true,
      transitionType: "fade",
      transitionDuration: 150,
    },
  },
  {
    id: "tutorial",
    name: "Tutorial",
    description: "Screen with annotations",
    defaults: {
      cameraEnabled: false,
      microphoneEnabled: true,
      desktopAudioEnabled: false,
      cursorVisible: true,
      cursorHighlightEnabled: true,
      annotationsEnabled: true,
      transitionType: "crossfade",
      transitionDuration: 250,
    },
  },
];
