import React, { useCallback, useRef, useState, useEffect, useMemo } from "react";
import { Stage, Layer, Rect, Transformer, Line } from "react-konva";
import type Konva from "konva";
import { usePresentationStore, getVisibleObjects } from "../store";
import type { PresentationObject } from "../types";
import { createDefaultObject } from "../constants";
import { clamp } from "@/components/timeline/timelineCore";
import { PresentationShapeRenderer } from "./PresentationShapeRenderer";
import { MarqueeSelection } from "./MarqueeSelection";
import { usePresentationKeyboardShortcuts } from "../interaction/useKeyboardShortcuts";
import {
  computeDragBound,
  computeSnapGuides,
  type AlignmentGuide,
  type SnapTarget,
} from "./snapMath";

interface PresentationCanvasProps {
  width: number;
  height: number;
  currentTime: number;
  isPlaying: boolean;
  /** Optional override for the stage scale; defaults to the store's canvasZoom. */
  stageScale?: number;
  onSeek?: (time: number) => void;
}

export const PresentationCanvas: React.FC<PresentationCanvasProps> = ({
  width,
  height,
  currentTime,
  isPlaying,
  stageScale,
}) => {
  const {
    objects,
    selectedIds,
    activeTool,
    selectObject,
    clearSelection,
    updateObject,
    resizeObject,
    rotateObject,
    addObject,
    duplicateObject,
    removeObjects,
    setActiveTool,
    snapEnabled,
    snapThreshold,
    showAlignmentGuides,
    undo,
    redo,
    selectInRect,
    setContextMenu,
    setHoveredObjectId,
    canvasZoom,
    canvasOffset,
    isPanning,
    zoomBy,
    panBy,
    resetView,
    setCanvasOffset,
    setCanvasViewportSize,
  } = usePresentationStore();

  // Effective scale: explicit prop wins, otherwise the store's canvasZoom.
  const effectiveScale = stageScale ?? canvasZoom;

  // Publish the viewport size so toolbar zoom buttons can center on it.
  useEffect(() => {
    if (width > 0 && height > 0) setCanvasViewportSize({ width, height });
  }, [width, height, setCanvasViewportSize]);

  const stageRef = useRef<Konva.Stage>(null);
  const transformerRef = useRef<Konva.Transformer>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [drawPoints, setDrawPoints] = useState<number[]>([]);
  const [alignGuides, setAlignGuides] = useState<AlignmentGuide[]>([]);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  // Store access for creation mode
  const creatingTool = usePresentationStore((s) => s.creatingTool);
  const creatingPos = usePresentationStore((s) => s.creatingPos);
  const setCreatingTool = usePresentationStore((s) => s.setCreatingTool);
  const setCreatingPos = usePresentationStore((s) => s.setCreatingPos);

  // Enable all keyboard shortcuts when not playing (single handler — no duplicates)
  usePresentationKeyboardShortcuts(!isPlaying, {
    getZoomCenter: () => {
      const r = containerRef.current?.getBoundingClientRect();
      return r ? { x: r.width / 2, y: r.height / 2 } : { x: width / 2, y: height / 2 };
    },
  });

  // ── Creation mode: pointer events (toolbar → canvas) ──────────
  const marqueeStartRef = useRef<{ x: number; y: number } | null>(null);
  const [isMarqueeDrawing, setIsMarqueeDrawing] = useState(false);
  const panLastRef = useRef<{ x: number; y: number } | null>(null);

  // Convert a screen position (relative to the container) into normalized
  // world coordinates [0..1], accounting for the current zoom & pan.
  const screenToNormalized = useCallback(
    (screenX: number, screenY: number) => {
      const zoom = effectiveScale || 1;
      const worldX = (screenX - canvasOffset.x) / zoom;
      const worldY = (screenY - canvasOffset.y) / zoom;
      return { x: worldX / width, y: worldY / height };
    },
    [effectiveScale, canvasOffset, width, height]
  );

  const handleContainerPointerDown = useCallback((e: React.PointerEvent) => {
    const store = usePresentationStore.getState();
    if (isPlaying) return;

    // Space-pan: grab the canvas and drag to pan.
    if (store.isPanning) {
      const rect = containerRef.current?.getBoundingClientRect();
      if (rect) panLastRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      return;
    }

    if (store.creatingTool || store.activeTool) return;
    if (e.button !== 0) return;

    // Check if we clicked on a Konva object — if so, let Konva handle it
    const stage = stageRef.current;
    if (stage) {
      const pos = stage.getPointerPosition();
      if (pos) {
        const hit = stage.getIntersection(pos);
        if (hit && hit.name() === "__presentation_object__") return;
      }
    }

    // Start marquee on empty canvas (store start in screen px)
    const rect = containerRef.current?.getBoundingClientRect();
    if (rect) {
      marqueeStartRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      setIsMarqueeDrawing(true);
    }
  }, [isPlaying]);

  const handleContainerPointerMove = useCallback((e: React.PointerEvent) => {
    const store = usePresentationStore.getState();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    // Space-pan: move the canvas by the pointer delta.
    if (store.isPanning && panLastRef.current) {
      const dx = sx - panLastRef.current.x;
      const dy = sy - panLastRef.current.y;
      panLastRef.current = { x: sx, y: sy };
      store.panBy(dx, dy);
      return;
    }

    // Creation mode: ghost follows the pointer in world space.
    if (store.creatingTool) {
      const n = screenToNormalized(sx, sy);
      store.setCreatingPos({ x: clamp(n.x, 0, 1), y: clamp(n.y, 0, 1) });
      e.preventDefault();
      return;
    }

    // Marquee mode: update rect in screen px.
    if (isMarqueeDrawing && marqueeStartRef.current) {
      const start = marqueeStartRef.current;
      store.setMarqueeRect({
        x: Math.min(start.x, sx),
        y: Math.min(start.y, sy),
        w: Math.abs(sx - start.x),
        h: Math.abs(sy - start.y),
      });
    }
  }, [screenToNormalized, isMarqueeDrawing]);

  const handleContainerPointerUp = useCallback((e: React.PointerEvent) => {
    const store = usePresentationStore.getState();

    // End space-pan.
    if (store.isPanning) {
      panLastRef.current = null;
      return;
    }

    // Creation mode
    const tool = store.creatingTool;
    const pos = store.creatingPos;
    if (tool && pos) {
      const obj = createDefaultObject(tool, {
        startTime: Math.max(0, currentTime),
        endTime: Math.max(currentTime + 3, currentTime + 3),
        x: pos.x,
        y: pos.y,
      });
      store.addObject(obj);
      store.setActiveTool(null);
      store.setCreatingPos(null);
      store.setCreatingTool(null);
      e.preventDefault();
      return;
    }

    // Marquee mode: convert the screen-space rect to normalized world space
    // before hit-testing objects (which store positions as normalized 0..1).
    if (isMarqueeDrawing && store.marqueeRect) {
      const tl = screenToNormalized(store.marqueeRect.x, store.marqueeRect.y);
      const br = screenToNormalized(
        store.marqueeRect.x + store.marqueeRect.w,
        store.marqueeRect.y + store.marqueeRect.h
      );
      const normalizedRect = {
        x: Math.min(tl.x, br.x),
        y: Math.min(tl.y, br.y),
        w: Math.abs(br.x - tl.x),
        h: Math.abs(br.y - tl.y),
      };
      if (normalizedRect.w > 0.005 && normalizedRect.h > 0.005) {
        store.selectInRect(normalizedRect);
      }
      setIsMarqueeDrawing(false);
      store.setMarqueeRect(null);
      marqueeStartRef.current = null;
    }
  }, [currentTime, isMarqueeDrawing, screenToNormalized]);

  // Ghost object for live preview during creation (uses each tool's default
  // size so the preview matches what will actually be placed).
  const ghostObject = useMemo<PresentationObject | null>(() => {
    if (!creatingTool || !creatingPos || width <= 0 || height <= 0) return null;
    return createDefaultObject(creatingTool, {
      x: creatingPos.x,
      y: creatingPos.y,
      opacity: 0.4,
      startTime: currentTime,
      endTime: currentTime + 3,
      name: `Ghost ${creatingTool}`,
      locked: true,
    });
  }, [creatingTool, creatingPos, width, height, currentTime]);

  const visibleObjects = useMemo(
    () => getVisibleObjects(objects, currentTime),
    [objects, currentTime]
  );

  const selectedObjects = useMemo(
    () => visibleObjects.filter((o) => selectedIds.includes(o.id)),
    [visibleObjects, selectedIds]
  );

  const sortedObjects = useMemo(
    () => [...visibleObjects].sort((a, b) => a.layerIndex - b.layerIndex),
    [visibleObjects]
  );

  // Only re-attach transformer when selection or dimensions change, NOT when
  // object positions change (to avoid fighting Konva's native drag).
  useEffect(() => {
    if (transformerRef.current) {
      const nodes = stageRef.current?.find(
        `.${CSS.escape("__presentation_object__")}`
      ).filter((node) => selectedIds.includes(node.id())) ?? [];
      transformerRef.current.nodes(nodes);
      transformerRef.current.getLayer()?.batchDraw();
    }
  }, [selectedIds, width, height]);

  // Snap targets in world px (the space computeDragBound / computeSnapGuides
  // work in). Kept in a memo so the drag handlers don't rebuild per call.
  const snapTargets = useMemo<SnapTarget[]>(
    () =>
      visibleObjects.map((o) => ({
        id: o.id,
        x: o.x * width,
        y: o.y * height,
        width: o.width,
        height: o.height,
        hidden: o.hidden,
        locked: o.locked,
      })),
    [visibleObjects, width, height]
  );

  // Pointer → normalized world coords, inverse-transforming the stage so it
  // stays correct under zoom & pan.
  const getNormalizedPos = useCallback(
    (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
      const stage = stageRef.current;
      if (!stage) return { x: 0, y: 0 };
      const pos = stage.getPointerPosition();
      if (!pos) return { x: 0, y: 0 };
      const t = stage.getAbsoluteTransform().copy().invert();
      const world = t.point(pos);
      return { x: world.x / width, y: world.y / height };
    },
    [width, height]
  );

  const findSnapGuides = useCallback(
    (
      objX: number,
      objY: number,
      objW: number,
      objH: number,
      excludeId?: string
    ): AlignmentGuide[] =>
      computeSnapGuides(
        objX,
        objY,
        objW,
        objH,
        width,
        height,
        snapTargets,
        excludeId ?? "",
        snapEnabled,
        snapThreshold,
        effectiveScale
      ),
    [snapTargets, snapEnabled, snapThreshold, effectiveScale, width, height]
  );

  // Clamp + snap the dragged object's center (in world px) so it stays
  // on-canvas and magnetically snaps to other objects / canvas edges & center.
  const handleDragBound = useCallback(
    (obj: PresentationObject, pos: { x: number; y: number }): { x: number; y: number } =>
      computeDragBound({
        pos,
        objWidth: obj.width,
        objHeight: obj.height,
        canvasWidth: width,
        canvasHeight: height,
        targets: snapTargets,
        excludeId: obj.id,
        snapEnabled,
        snapThreshold,
        stageScale: effectiveScale,
      }),
    [snapTargets, snapEnabled, snapThreshold, effectiveScale, width, height]
  );

  // Ctrl/Cmd + wheel zooms toward the cursor; plain wheel pans.
  const handleWheel = useCallback(
    (e: Konva.KonvaEventObject<WheelEvent>) => {
      if (isPlaying) return;
      e.evt.preventDefault();
      const stage = e.target.getStage();
      if (!stage) return;
      const pointer = stage.getPointerPosition();
      if (!pointer) return;
      if (e.evt.ctrlKey || e.evt.metaKey) {
        const factor = e.evt.deltaY < 0 ? 1.1 : 1 / 1.1;
        zoomBy(factor, pointer);
      } else {
        panBy(-e.evt.deltaX, -e.evt.deltaY);
      }
    },
    [isPlaying, zoomBy, panBy]
  );

  const handleStageMouseDown = useCallback(
    (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
      if (isPlaying) return;

      if (e.target === e.target.getStage() || e.target.name() === "presentation-bg") {
        clearSelection();
        setAlignGuides([]);

        if (activeTool) {
          const pos = getNormalizedPos(e);
          setIsDrawing(true);
          setDrawPoints([pos.x * width, pos.y * height]);
        }
      }
    },
    [isPlaying, clearSelection, activeTool, getNormalizedPos, width, height]
  );

  const handleStageMouseMove = useCallback(
    (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
      if (!isDrawing || !activeTool) return;
      const pos = getNormalizedPos(e);
      setDrawPoints((prev) => [...prev, pos.x * width, pos.y * height]);
    },
    [isDrawing, activeTool, getNormalizedPos, width, height]
  );

  const handleStageMouseUp = useCallback(
    (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
      if (!isDrawing || !activeTool) {
        setIsDrawing(false);
        return;
      }

      const pos = getNormalizedPos(e);
      const finalPoints = [...drawPoints, pos.x * width, pos.y * height];

      setIsDrawing(false);
      setDrawPoints([]);

      if (activeTool === "freehand") {
        if (finalPoints.length < 4) return;
        const obj = createDefaultObject("freehand", {
          startTime: Math.max(0, currentTime),
          endTime: Math.max(currentTime + 3, currentTime + 3),
          freehandPath: {
            points: finalPoints,
            brushSize: 4,
            brushColor: "#ff0000",
            smoothing: 0.5,
          },
        });
        addObject(obj);
        return;
      }

      const firstX = drawPoints[0] ?? pos.x * width;
      const firstY = drawPoints[1] ?? pos.y * height;
      const lastX = pos.x * width;
      const lastY = pos.y * height;

      const drawWidth = lastX - firstX;
      const drawHeight = lastY - firstY;

      if (Math.abs(drawWidth) < 5 && Math.abs(drawHeight) < 5) {
        const obj = createDefaultObject(activeTool, {
          startTime: Math.max(0, currentTime),
          endTime: Math.max(currentTime + 3, currentTime + 3),
          x: pos.x,
          y: pos.y,
        });
        addObject(obj);
        return;
      }

      const centerX = (firstX + lastX) / 2 / width;
      const centerY = (firstY + lastY) / 2 / height;
      const objW = Math.abs(drawWidth);
      const objH = Math.abs(drawHeight);

      const obj = createDefaultObject(activeTool, {
        startTime: Math.max(0, currentTime),
        endTime: Math.max(currentTime + 3, currentTime + 3),
        x: centerX,
        y: centerY,
        width: objW,
        height: objH,
      });
      addObject(obj);
    },
    [isDrawing, activeTool, drawPoints, currentTime, addObject, width, height, getNormalizedPos]
  );

  const handleObjectClick = useCallback(
    (id: string, e: Konva.KonvaEventObject<MouseEvent>) => {
      if (isPlaying) return;
      const nativeEvent = e.evt as MouseEvent;
      selectObject(id, nativeEvent.shiftKey);
      setAlignGuides([]);
    },
    [isPlaying, selectObject]
  );

  // Multi-select drag state: snapshot the selection's normalized positions
  // at drag start so we can move every selected object by the same delta
  // without drift (absolute positioning, not repeated deltas).
  const dragSelectionStartRef = useRef<Map<string, { x: number; y: number }> | null>(null);
  const dragStartNodePosRef = useRef<{ x: number; y: number } | null>(null);
  const dragLatestRef = useRef<{ id: string; nx: number; ny: number } | null>(null);
  const dragRafRef = useRef<number | null>(null);

  const applyDrag = useCallback(() => {
    dragRafRef.current = null;
    const latest = dragLatestRef.current;
    const startNode = dragStartNodePosRef.current;
    const startSel = dragSelectionStartRef.current;
    if (!latest || !startNode || !startSel) return;
    const dx = (latest.nx - startNode.x) / width;
    const dy = (latest.ny - startNode.y) / height;
    const state = usePresentationStore.getState();
    const sel = state.selectedIds.includes(latest.id) ? state.selectedIds : [latest.id];
    const patches: { id: string; patch: { x: number; y: number } }[] = [];
    for (const sid of sel) {
      const sp = startSel.get(sid);
      if (!sp) continue;
      patches.push({
        id: sid,
        patch: {
          x: clamp(sp.x + dx, 0, 1),
          y: clamp(sp.y + dy, 0, 1),
        },
      });
    }
    if (patches.length > 0) state.updateObjects(patches);
  }, [width, height]);

  const handleDragStart = useCallback(
    (id: string, e: Konva.KonvaEventObject<DragEvent>) => {
      if (isPlaying) return;
      const node = e.target;
      const state = usePresentationStore.getState();
      // If the grabbed object isn't part of the current selection, select just it.
      if (!state.selectedIds.includes(id)) state.selectObject(id, false);
      const sel = state.selectedIds.includes(id) ? state.selectedIds : [id];
      const map = new Map<string, { x: number; y: number }>();
      for (const sid of sel) {
        const o = state.objects.find((o2) => o2.id === sid);
        if (o && !o.locked) map.set(sid, { x: o.x, y: o.y });
      }
      dragSelectionStartRef.current = map;
      dragStartNodePosRef.current = { x: node.x(), y: node.y() };
      // Snapshot once before the drag so the whole move is a single undo step.
      state.commitUndoSnapshot();
      setDraggingId(id);
      const stage = node.getStage();
      if (stage) {
        const container = stage.container();
        if (container) container.style.cursor = "grabbing";
      }
    },
    [isPlaying]
  );

  const handleDragMove = useCallback(
    (id: string, e: Konva.KonvaEventObject<DragEvent>) => {
      const node = e.target;
      const nx = node.x();
      const ny = node.y();
      // Coalesce store writes to one per frame.
      dragLatestRef.current = { id, nx, ny };
      if (dragRafRef.current === null) {
        dragRafRef.current = requestAnimationFrame(applyDrag);
      }
      const obj = objects.find((o) => o.id === id);
      if (obj) {
        const guides = findSnapGuides(nx, ny, obj.width, obj.height, id);
        setAlignGuides(guides);
      }
    },
    [objects, findSnapGuides, applyDrag]
  );

  const handleDragEnd = useCallback(
    (id: string, e: Konva.KonvaEventObject<DragEvent>) => {
      const node = e.target;
      if (dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      // Flush the final position from the latest pointer event.
      dragLatestRef.current = { id, nx: node.x(), ny: node.y() };
      applyDrag();
      dragLatestRef.current = null;
      dragSelectionStartRef.current = null;
      dragStartNodePosRef.current = null;
      setDraggingId(null);
      const stage = node.getStage();
      if (stage) {
        const container = stage.container();
        if (container) container.style.cursor = "grab";
      }
      setAlignGuides([]);
    },
    [applyDrag]
  );

  const handleTransformEnd = useCallback(
    (id: string, node: Konva.Node) => {
      const scaleX = node.scaleX();
      const scaleY = node.scaleY();
      node.scaleX(1);
      node.scaleY(1);

      updateObject(id, {
        x: node.x() / width,
        y: node.y() / height,
        rotation: node.rotation(),
        width: Math.max(5, node.width() * scaleX),
        height: Math.max(5, node.height() * scaleY),
      });
    },
    [width, height, updateObject]
  );

  if (width <= 0 || height <= 0) return null;

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
    });
  };

  return (
    <div
      ref={containerRef}
      className="absolute inset-0"
      style={{ touchAction: "none" }}
      onContextMenu={handleContextMenu}
      onPointerDown={handleContainerPointerDown}
      onPointerMove={handleContainerPointerMove}
      onPointerUp={handleContainerPointerUp}
      onPointerLeave={() => {
        if (creatingTool) {
          setCreatingPos(null);
          setCreatingTool(null);
        }
      }}
    >
    <Stage
      ref={stageRef}
      width={width}
      height={height}
      scaleX={effectiveScale}
      scaleY={effectiveScale}
      x={canvasOffset.x}
      y={canvasOffset.y}
      onMouseDown={handleStageMouseDown}
      onMouseMove={handleStageMouseMove}
      onMouseUp={handleStageMouseUp}
      onTouchStart={handleStageMouseDown}
      onTouchMove={handleStageMouseMove}
      onTouchEnd={handleStageMouseUp}
      onWheel={handleWheel}
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        pointerEvents: isPlaying ? "none" : "auto",
        cursor: isPanning ? "grab" : activeTool ? "crosshair" : "default",
      }}
    >
      <Layer name="presentation-objects">
        {/* Background rect to capture events and reset cursor */}
        <Rect
          name="presentation-bg"
          x={0}
          y={0}
          width={width}
          height={height}
          fill="transparent"
          listening={!isPlaying && !activeTool}
        />
        {sortedObjects.map((obj) => (
          <PresentationShapeRenderer
            key={obj.id}
            obj={obj}
            stageWidth={width}
            stageHeight={height}
            isSelected={selectedIds.includes(obj.id)}
            isHovered={hoveredId === obj.id}
            isDragging={draggingId === obj.id}
            onSelect={(e) => handleObjectClick(obj.id, e)}
            onHoverEnter={() => setHoveredId(obj.id)}
            onHoverLeave={() => setHoveredId((prev) => (prev === obj.id ? null : prev))}
            onDragStart={(e) => handleDragStart(obj.id, e)}
            onDragMove={(e) => handleDragMove(obj.id, e)}
            onDragEnd={(e) => handleDragEnd(obj.id, e)}
            onTransformEnd={(node) => handleTransformEnd(obj.id, node)}
            onDragBound={handleDragBound}
          />
        ))}

        {/* Ghost preview while dragging tool from toolbar */}
        {ghostObject && (
          <PresentationShapeRenderer
            obj={ghostObject}
            stageWidth={width}
            stageHeight={height}
            isSelected={false}
            isHovered={false}
            isDragging={false}
            onSelect={() => {}}
            onHoverEnter={() => {}}
            onHoverLeave={() => {}}
            onDragStart={() => {}}
            onDragMove={() => {}}
            onDragEnd={() => {}}
            onTransformEnd={() => {}}
            onDragBound={(_, pos) => pos}
          />
        )}

        {isDrawing && drawPoints.length >= 4 && activeTool === "freehand" && (
          <Line
            points={drawPoints}
            stroke="#ff0000"
            strokeWidth={4}
            tension={0.5}
            lineCap="round"
            lineJoin="round"
            globalCompositeOperation="source-over"
            listening={false}
          />
        )}

        {selectedIds.length > 0 && (
          <Transformer
            ref={transformerRef}
            boundBoxFunc={(oldBox, newBox) => {
              if (newBox.width < 10 || newBox.height < 10) return oldBox;
              return newBox;
            }}
            rotateEnabled={true}
            rotationAnchors={["top-right"]}
            enabledAnchors={[
              "top-left", "top-center", "top-right",
              "middle-left", "middle-right",
              "bottom-left", "bottom-center", "bottom-right",
            ]}
            borderStroke="#3b82f6"
            borderStrokeWidth={1.5}
            anchorFill="#ffffff"
            anchorStroke="#3b82f6"
            anchorSize={8}
            anchorCornerRadius={2}
            keepRatio={false}
          />
        )}

        {showAlignmentGuides &&
          alignGuides.map((guide, i) => (
            <Line
              key={`guide-${i}`}
              points={[
                guide.line.x1,
                guide.line.y1,
                guide.line.x2,
                guide.line.y2,
              ]}
              stroke="#3b82f6"
              strokeWidth={0.5}
              dash={[4, 4]}
              listening={false}
            />
          ))}
      </Layer>
    </Stage>
    {/* Marquee selection overlay (purely visual) */}
    <MarqueeSelection />
  </div>
  );
};
