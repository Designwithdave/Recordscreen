import React, { useCallback, useRef, useState, useEffect, useMemo } from "react";
import { Stage, Layer, Rect, Transformer, Line, Group } from "react-konva";
import type Konva from "konva";
import { usePresentationStore, getVisibleObjects } from "../store";
import type { PresentationObject, PresentationToolId } from "../types";
import { createDefaultObject } from "../constants";
import { clamp } from "@/components/timeline/timelineCore";
import { PresentationShapeRenderer } from "./PresentationShapeRenderer";
import { MarqueeSelection } from "./MarqueeSelection";
import { usePresentationKeyboardShortcuts } from "../interaction/useKeyboardShortcuts";

interface PresentationCanvasProps {
  width: number;
  height: number;
  currentTime: number;
  isPlaying: boolean;
  stageScale?: number;
  onSeek?: (time: number) => void;
}

interface AlignmentGuide {
  line: { x1: number; y1: number; x2: number; y2: number };
  type: "vertical" | "horizontal";
}

export const PresentationCanvas: React.FC<PresentationCanvasProps> = ({
  width,
  height,
  currentTime,
  isPlaying,
  stageScale = 1,
}) => {
  const {
    objects,
    selectedIds,
    activeTool,
    selectObject,
    clearSelection,
    updateObject,
    moveObject,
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
    // New interaction state
    selectInRect,
    setContextMenu,
    setHoveredObjectId,
  } = usePresentationStore();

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
  usePresentationKeyboardShortcuts(!isPlaying);

  // ── Creation mode: pointer events (toolbar → canvas) ──────────
  const marqueeStartRef = useRef<{ x: number; y: number } | null>(null);
  const [isMarqueeDrawing, setIsMarqueeDrawing] = useState(false);

  const handleContainerPointerDown = useCallback((e: React.PointerEvent) => {
    const store = usePresentationStore.getState();
    if (store.creatingTool || store.activeTool || isPlaying) return;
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

    // Start marquee on empty canvas
    const rect = containerRef.current?.getBoundingClientRect();
    if (rect) {
      marqueeStartRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      setIsMarqueeDrawing(true);
    }
  }, [isPlaying]);

  const handleContainerPointerMove = useCallback((e: React.PointerEvent) => {
    const store = usePresentationStore.getState();

    // Creation mode
    if (store.creatingTool && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const x = clamp((e.clientX - rect.left) / width, 0, 1);
      const y = clamp((e.clientY - rect.top) / height, 0, 1);
      store.setCreatingPos({ x, y });
      e.preventDefault();
      return;
    }

    // Marquee mode
    if (isMarqueeDrawing && marqueeStartRef.current && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const sx = marqueeStartRef.current.x;
      const sy = marqueeStartRef.current.y;
      store.setMarqueeRect({
        x: Math.min(sx, x),
        y: Math.min(sy, y),
        w: Math.abs(x - sx),
        h: Math.abs(y - sy),
      });
    }
  }, [width, height, isMarqueeDrawing]);

  const handleContainerPointerUp = useCallback((e: React.PointerEvent) => {
    const store = usePresentationStore.getState();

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

    // Marquee mode
    if (isMarqueeDrawing && store.marqueeRect && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const normalizedRect = {
        x: store.marqueeRect.x / rect.width,
        y: store.marqueeRect.y / rect.height,
        w: store.marqueeRect.w / rect.width,
        h: store.marqueeRect.h / rect.height,
      };
      if (normalizedRect.w > 0.005 && normalizedRect.h > 0.005) {
        store.selectInRect(normalizedRect);
      }
      setIsMarqueeDrawing(false);
      store.setMarqueeRect(null);
      marqueeStartRef.current = null;
    }
  }, [currentTime, isMarqueeDrawing]);

  // Ghost object for live preview during creation
  const ghostObject = useMemo<PresentationObject | null>(() => {
    if (!creatingTool || !creatingPos || width <= 0 || height <= 0) return null;
    return createDefaultObject(creatingTool, {
      x: creatingPos.x,
      y: creatingPos.y,
      width: 200,
      height: 120,
      opacity: 0.4,
      startTime: currentTime,
      endTime: currentTime + 3,
      name: `Ghost ${creatingTool}`,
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

  const getNormalizedPos = useCallback(
    (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
      const stage = stageRef.current;
      if (!stage) return { x: 0, y: 0 };
      const pos = stage.getPointerPosition();
      if (!pos) return { x: 0, y: 0 };
      return { x: pos.x / width, y: pos.y / height };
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
    ): AlignmentGuide[] => {
      if (!snapEnabled) return [];
      const guides: AlignmentGuide[] = [];
      const threshold = snapThreshold / (stageScale || 1);

      const objL = objX - objW / 2;
      const objR = objX + objW / 2;
      const objT = objY - objH / 2;
      const objB = objY + objH / 2;
      const objCX = objX;
      const objCY = objY;

      for (const o of visibleObjects) {
        if (o.id === excludeId) continue;
        if (o.hidden || o.locked) continue;

        const ox = o.x * width;
        const oy = o.y * height;
        const ow = o.width;
        const oh = o.height;
        const oL = ox - ow / 2;
        const oR = ox + ow / 2;
        const oT = oy - oh / 2;
        const oB = oy + oh / 2;
        const oCX = ox;
        const oCY = oy;

        if (Math.abs(objL - oL) < threshold) {
          guides.push({ line: { x1: oL, y1: 0, x2: oL, y2: height }, type: "vertical" });
        }
        if (Math.abs(objR - oR) < threshold) {
          guides.push({ line: { x1: oR, y1: 0, x2: oR, y2: height }, type: "vertical" });
        }
        if (Math.abs(objT - oT) < threshold) {
          guides.push({ line: { x1: 0, y1: oT, x2: width, y2: oT }, type: "horizontal" });
        }
        if (Math.abs(objB - oB) < threshold) {
          guides.push({ line: { x1: 0, y1: oB, x2: width, y2: oB }, type: "horizontal" });
        }
        if (Math.abs(objCX - oCX) < threshold) {
          guides.push({ line: { x1: oCX, y1: 0, x2: oCX, y2: height }, type: "vertical" });
        }
        if (Math.abs(objCY - oCY) < threshold) {
          guides.push({ line: { x1: 0, y1: oCY, x2: width, y2: oCY }, type: "horizontal" });
        }
      }

      const halfW = width / 2;
      const halfH = height / 2;
      if (Math.abs(objL) < threshold)
        guides.push({ line: { x1: 0, y1: 0, x2: 0, y2: height }, type: "vertical" });
      if (Math.abs(objR - width) < threshold)
        guides.push({ line: { x1: width, y1: 0, x2: width, y2: height }, type: "vertical" });
      if (Math.abs(objT) < threshold)
        guides.push({ line: { x1: 0, y1: 0, x2: width, y2: 0 }, type: "horizontal" });
      if (Math.abs(objB - height) < threshold)
        guides.push({ line: { x1: 0, y1: height, x2: width, y2: height }, type: "horizontal" });
      if (Math.abs(objCX - halfW) < threshold)
        guides.push({ line: { x1: halfW, y1: 0, x2: halfW, y2: height }, type: "vertical" });
      if (Math.abs(objCY - halfH) < threshold)
        guides.push({ line: { x1: 0, y1: halfH, x2: width, y2: halfH }, type: "horizontal" });

      return guides;
    },
    [snapEnabled, snapThreshold, stageScale, width, height, visibleObjects]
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

  const handleDragStart = useCallback(
    (id: string, e: Konva.KonvaEventObject<DragEvent>) => {
      if (isPlaying) return;
      setDraggingId(id);
      const stage = e.target.getStage();
      if (stage) {
        const container = stage.container();
        if (container) container.style.cursor = "grabbing";
      }
    },
    [isPlaying]
  );

  const isDraggingRef = useRef(false);
  const draggedIdRef = useRef<string | null>(null);
  const dragThrottleRef = useRef<number | null>(null);

  const handleDragMove = useCallback(
    (id: string, e: Konva.KonvaEventObject<DragEvent>) => {
      const node = e.target;
      const nx = node.x();
      const ny = node.y();
      const obj = objects.find((o) => o.id === id);
      if (!obj) return;

      isDraggingRef.current = true;
      draggedIdRef.current = id;

      // Real-time store update throttled to every other frame for performance
      if (dragThrottleRef.current !== null) {
        cancelAnimationFrame(dragThrottleRef.current);
      }
      dragThrottleRef.current = requestAnimationFrame(() => {
        moveObject(id, (nx / width) - obj.x, (ny / height) - obj.y);
        dragThrottleRef.current = null;
      });

      const guides = findSnapGuides(nx, ny, obj.width, obj.height, id);
      setAlignGuides(guides);
    },
    [objects, findSnapGuides, width, height, moveObject]
  );

  const handleDragEnd = useCallback(
    (id: string, e: Konva.KonvaEventObject<DragEvent>) => {
      const node = e.target;
      const nx = node.x();
      const ny = node.y();
      // Flush any pending throttled update
      if (dragThrottleRef.current !== null) {
        cancelAnimationFrame(dragThrottleRef.current);
        dragThrottleRef.current = null;
      }
      isDraggingRef.current = false;
      draggedIdRef.current = null;
      setDraggingId(null);
      const stage = e.target.getStage();
      if (stage) {
        const container = stage.container();
        if (container) container.style.cursor = "grab";
      }
      updateObject(id, {
        x: nx / width,
        y: ny / height,
      });
      setAlignGuides([]);
    },
    [width, height, updateObject]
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
      onMouseDown={handleStageMouseDown}
      onMouseMove={handleStageMouseMove}
      onMouseUp={handleStageMouseUp}
      onTouchStart={handleStageMouseDown}
      onTouchMove={handleStageMouseMove}
      onTouchEnd={handleStageMouseUp}
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        pointerEvents: isPlaying ? "none" : "auto",
        cursor: activeTool ? "crosshair" : "default",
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
            rotateEnabled={false}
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
