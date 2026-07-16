import { useCallback, useRef, useState } from "react";
import { getStroke } from "perfect-freehand";
import type { PresentationObject } from "../types";
import { usePresentationStore } from "../store";
import { createDefaultObject } from "../constants";

function getSvgPathFromStroke(stroke: number[][]) {
  if (!stroke.length) return "";
  const d = stroke.reduce(
    (acc, [x0, y0], i, arr) => {
      const [x1, y1] = arr[(i + 1) % arr.length];
      acc.push(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
      return acc;
    },
    [] as number[]
  );
  const qs = d.map((v, i, a) => {
    if (i === 0) return `M${v.toFixed(1)},${a[1].toFixed(1)} Q`;
    if (i % 4 === 0) return `${v.toFixed(1)},${a[i + 1].toFixed(1)} `;
    return "";
  }).join("");
  return `${qs}Z`;
}

interface UseFreehandOptions {
  currentTime: number;
  stageWidth: number;
  stageHeight: number;
  brushSize?: number;
  brushColor?: string;
  smoothing?: number;
}

export function useFreehand({
  currentTime,
  stageWidth,
  stageHeight,
  brushSize = 4,
  brushColor = "#ff0000",
  smoothing = 0.5,
}: UseFreehandOptions) {
  const [isDrawing, setIsDrawing] = useState(false);
  const [points, setPoints] = useState<[number, number, number][]>([]);
  const [svgPath, setSvgPath] = useState<string>("");
  const pointsRef = useRef<[number, number, number][]>([]);
  const addObject = usePresentationStore((s) => s.addObject);

  const getCanvasPos = useCallback((e: React.PointerEvent<HTMLElement>): [number, number] => {
    const target = e.currentTarget;
    const rect = target.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  }, []);

  const startDrawing = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const pos = getCanvasPos(e);
    const pt: [number, number, number] = [pos[0], pos[1], 0.5];
    pointsRef.current = [pt];
    setPoints([pt]);
    setIsDrawing(true);
  }, [getCanvasPos]);

  const continueDrawing = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (!isDrawing) return;
    const pos = getCanvasPos(e);
    const pt: [number, number, number] = [pos[0], pos[1], 0.5];
    pointsRef.current = [...pointsRef.current, pt];
    setPoints([...pointsRef.current]);

    const stroke = getStroke(pointsRef.current, {
      size: brushSize,
      thinning: 0.5,
      smoothing,
      streamline: 0.5,
      simulatePressure: true,
    });

    setSvgPath(getSvgPathFromStroke(stroke));
  }, [isDrawing, getCanvasPos, brushSize, smoothing]);

  const endDrawing = useCallback((e?: React.PointerEvent<HTMLElement>) => {
    setIsDrawing(false);
    if (pointsRef.current.length < 2) {
      pointsRef.current = [];
      setPoints([]);
      setSvgPath("");
      return;
    }

    const stroke = getStroke(pointsRef.current, {
      size: brushSize,
      thinning: 0.5,
      smoothing,
      streamline: 0.5,
      simulatePressure: true,
    });

    const path = getSvgPathFromStroke(stroke);

    const allX = pointsRef.current.map((p) => p[0]);
    const allY = pointsRef.current.map((p) => p[1]);
    const minX = Math.min(...allX);
    const maxX = Math.max(...allX);
    const minY = Math.min(...allY);
    const maxY = Math.max(...allY);

    const obj: PresentationObject = createDefaultObject("freehand", {
      x: (minX + maxX) / 2 / stageWidth,
      y: (minY + maxY) / 2 / stageHeight,
      width: Math.max(10, maxX - minX),
      height: Math.max(10, maxY - minY),
      startTime: Math.max(0, currentTime),
      endTime: Math.max(currentTime + 3, currentTime + 3),
      freehandPath: {
        points: pointsRef.current.flatMap((p) => [p[0] - minX, p[1] - minY]),
        brushSize,
        brushColor: brushColor,
        smoothing,
      },
    });

    addObject(obj);
    pointsRef.current = [];
    setPoints([]);
    setSvgPath("");
  }, [brushSize, smoothing, brushColor, currentTime, stageWidth, stageHeight, addObject]);

  const cancelDrawing = useCallback(() => {
    setIsDrawing(false);
    pointsRef.current = [];
    setPoints([]);
    setSvgPath("");
  }, []);

  return {
    isDrawing,
    points,
    svgPath,
    startDrawing,
    continueDrawing,
    endDrawing,
    cancelDrawing,
  };
}
