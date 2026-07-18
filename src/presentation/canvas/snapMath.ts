function clamp(value: number, min: number, max: number): number {
  if (min > max) [min, max] = [max, min];
  return Math.max(min, Math.min(max, value));
}

export interface SnapTarget {
  x: number;
  y: number;
  width: number;
  height: number;
  id: string;
  hidden?: boolean;
  locked?: boolean;
}

export interface AlignmentGuide {
  line: { x1: number; y1: number; x2: number; y2: number };
  type: "vertical" | "horizontal";
}

export interface DragBoundInput {
  pos: { x: number; y: number };
  objWidth: number;
  objHeight: number;
  canvasWidth: number;
  canvasHeight: number;
  targets: SnapTarget[];
  excludeId: string;
  snapEnabled: boolean;
  snapThreshold: number;
  stageScale?: number;
}

/**
 * Clamp a dragged object's center (in world px) so the object stays fully
 * on-canvas, AND magnetically snap its left/right/center-x and top/bottom/
 * center-y edges to other objects' edges/centers plus the canvas edges and
 * center. This is the single source of truth used both by the canvas's
 * `dragBoundFunc` and by the unit tests.
 */
export function computeDragBound(input: DragBoundInput): { x: number; y: number } {
  const { pos, objWidth, objHeight, canvasWidth, canvasHeight } = input;
  const halfW = objWidth / 2;
  const halfH = objHeight / 2;
  const minX = Math.min(halfW, canvasWidth - halfW);
  const maxX = Math.max(minX, canvasWidth - halfW);
  const minY = Math.min(halfH, canvasHeight - halfH);
  const maxY = Math.max(minY, canvasHeight - halfH);
  let x = clamp(pos.x, minX, maxX);
  let y = clamp(pos.y, minY, maxY);

  if (!input.snapEnabled) return { x, y };
  const threshold = input.snapThreshold / (input.stageScale || 1);

  const xTargets: number[] = [];
  const yTargets: number[] = [];
  for (const o of input.targets) {
    if (o.id === input.excludeId || o.hidden || o.locked) continue;
    xTargets.push(o.x - o.width / 2, o.x + o.width / 2, o.x);
    yTargets.push(o.y - o.height / 2, o.y + o.height / 2, o.y);
  }
  xTargets.push(0, canvasWidth, canvasWidth / 2);
  yTargets.push(0, canvasHeight, canvasHeight / 2);

  const xEdges = [
    { get: (px: number) => px - halfW, set: (t: number) => t + halfW },
    { get: (px: number) => px + halfW, set: (t: number) => t - halfW },
    { get: (px: number) => px, set: (t: number) => t },
  ];
  let bestX = { dist: threshold, value: x };
  for (const t of xTargets) {
    for (const e of xEdges) {
      const d = Math.abs(e.get(x) - t);
      if (d < bestX.dist) bestX = { dist: d, value: e.set(t) };
    }
  }
  const yEdges = [
    { get: (py: number) => py - halfH, set: (t: number) => t + halfH },
    { get: (py: number) => py + halfH, set: (t: number) => t - halfH },
    { get: (py: number) => py, set: (t: number) => t },
  ];
  let bestY = { dist: threshold, value: y };
  for (const t of yTargets) {
    for (const e of yEdges) {
      const d = Math.abs(e.get(y) - t);
      if (d < bestY.dist) bestY = { dist: d, value: e.set(t) };
    }
  }

  x = clamp(bestX.value, minX, maxX);
  y = clamp(bestY.value, minY, maxY);
  return { x, y };
}

/**
 * Compute the dashed alignment guides to render while dragging. Pure / testable.
 */
export function computeSnapGuides(
  objX: number,
  objY: number,
  objW: number,
  objH: number,
  canvasWidth: number,
  canvasHeight: number,
  targets: SnapTarget[],
  excludeId: string,
  snapEnabled: boolean,
  snapThreshold: number,
  stageScale = 1
): AlignmentGuide[] {
  if (!snapEnabled) return [];
  const guides: AlignmentGuide[] = [];
  const threshold = snapThreshold / (stageScale || 1);

  const objL = objX - objW / 2;
  const objR = objX + objW / 2;
  const objT = objY - objH / 2;
  const objB = objY + objH / 2;
  const objCX = objX;
  const objCY = objY;

  for (const o of targets) {
    if (o.id === excludeId || o.hidden || o.locked) continue;
    const oL = o.x - o.width / 2;
    const oR = o.x + o.width / 2;
    const oT = o.y - o.height / 2;
    const oB = o.y + o.height / 2;
    const oCX = o.x;
    const oCY = o.y;

    if (Math.abs(objL - oL) < threshold)
      guides.push({ line: { x1: oL, y1: 0, x2: oL, y2: canvasHeight }, type: "vertical" });
    if (Math.abs(objR - oR) < threshold)
      guides.push({ line: { x1: oR, y1: 0, x2: oR, y2: canvasHeight }, type: "vertical" });
    if (Math.abs(objT - oT) < threshold)
      guides.push({ line: { x1: 0, y1: oT, x2: canvasWidth, y2: oT }, type: "horizontal" });
    if (Math.abs(objB - oB) < threshold)
      guides.push({ line: { x1: 0, y1: oB, x2: canvasWidth, y2: oB }, type: "horizontal" });
    if (Math.abs(objCX - oCX) < threshold)
      guides.push({ line: { x1: oCX, y1: 0, x2: oCX, y2: canvasHeight }, type: "vertical" });
    if (Math.abs(objCY - oCY) < threshold)
      guides.push({ line: { x1: 0, y1: oCY, x2: canvasWidth, y2: oCY }, type: "horizontal" });
  }

  const halfW = canvasWidth / 2;
  const halfH = canvasHeight / 2;
  if (Math.abs(objL) < threshold)
    guides.push({ line: { x1: 0, y1: 0, x2: 0, y2: canvasHeight }, type: "vertical" });
  if (Math.abs(objR - canvasWidth) < threshold)
    guides.push({ line: { x1: canvasWidth, y1: 0, x2: canvasWidth, y2: canvasHeight }, type: "vertical" });
  if (Math.abs(objT) < threshold)
    guides.push({ line: { x1: 0, y1: 0, x2: canvasWidth, y2: 0 }, type: "horizontal" });
  if (Math.abs(objB - canvasHeight) < threshold)
    guides.push({ line: { x1: 0, y1: canvasHeight, x2: canvasWidth, y2: canvasHeight }, type: "horizontal" });
  if (Math.abs(objCX - halfW) < threshold)
    guides.push({ line: { x1: halfW, y1: 0, x2: halfW, y2: canvasHeight }, type: "vertical" });
  if (Math.abs(objCY - halfH) < threshold)
    guides.push({ line: { x1: 0, y1: halfH, x2: canvasWidth, y2: halfH }, type: "horizontal" });

  return guides;
}
