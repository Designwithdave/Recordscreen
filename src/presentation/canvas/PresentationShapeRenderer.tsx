import React, { useRef } from "react";
import {
  Group,
  Rect,
  Circle,
  Ellipse,
  Text,
  Arrow,
  Line,
} from "react-konva";
import type Konva from "konva";
import type { PresentationObject } from "../types";

interface PresentationShapeRendererProps {
  obj: PresentationObject;
  stageWidth: number;
  stageHeight: number;
  isSelected: boolean;
  isHovered: boolean;
  isDragging: boolean;
  onSelect: (e: Konva.KonvaEventObject<MouseEvent>) => void;
  onHoverEnter: () => void;
  onHoverLeave: () => void;
  onDragStart: (e: Konva.KonvaEventObject<DragEvent>) => void;
  onDragMove: (e: Konva.KonvaEventObject<DragEvent>) => void;
  onDragEnd: (e: Konva.KonvaEventObject<DragEvent>) => void;
  onTransformEnd: (node: Konva.Node) => void;
  onDragBound: (
    obj: PresentationObject,
    pos: { x: number; y: number }
  ) => { x: number; y: number };
}

function toDashArray(style: string): number[] {
  switch (style) {
    case "dashed": return [10, 5];
    case "dotted": return [3, 5];
    default: return [];
  }
}

export const PresentationShapeRenderer: React.FC<PresentationShapeRendererProps> = ({
  obj,
  stageWidth,
  stageHeight,
  isSelected,
  isHovered,
  isDragging,
  onSelect,
  onHoverEnter,
  onHoverLeave,
  onDragStart,
  onDragMove,
  onDragEnd,
  onTransformEnd,
  onDragBound,
}) => {
  const groupRef = useRef<Konva.Group>(null);

  const px = obj.x * stageWidth;
  const py = obj.y * stageHeight;
  const dashArray = toDashArray(obj.stroke.style);

  const fillColor = obj.fill.type === "transparent"
    ? "transparent"
    : obj.fill.color;
  const fillOpacity = obj.fill.type === "transparent" ? 0 : obj.fill.opacity * obj.opacity;

  // Visual feedback multipliers
  const hoverScale = isHovered && !isDragging ? 1.02 : 1;
  const dragScale = isDragging ? 1.04 : 1;
  const finalScale = hoverScale * dragScale;

  const hoverShadow = isHovered ? 4 : 0;
  const dragShadow = isDragging ? 12 : 0;
  const finalShadowBlur = Math.max(obj.shadow.blur, hoverShadow + dragShadow);

  const hoverShadowOpacity = isHovered ? Math.min(1, obj.shadow.opacity + 0.15) : obj.shadow.opacity;
  const dragShadowOpacity = isDragging ? Math.min(1, obj.shadow.opacity + 0.3) : hoverShadowOpacity;

  // Selection border/glow
  const selectionProps = isSelected
    ? {
        stroke: "#3b82f6",
        strokeWidth: Math.max(1, obj.stroke.width + 1.5),
        strokeOpacity: 0.9,
        shadowColor: "#3b82f6",
        shadowBlur: 10,
        shadowOpacity: 0.4,
        shadowEnabled: true,
      }
    : {};

  const commonProps = {
    id: obj.id,
    name: "__presentation_object__",
    x: px,
    y: py,
    width: obj.width,
    height: obj.height,
    rotation: obj.rotation,
    opacity: isDragging ? Math.max(0.85, obj.opacity) : obj.opacity,
    draggable: !obj.locked,
    dragBoundFunc: !obj.locked
      ? (pos: { x: number; y: number }) => onDragBound(obj, pos)
      : undefined,
    cursor: obj.locked ? "not-allowed" : isDragging ? "grabbing" : "grab",
    onClick: onSelect,
    onTap: onSelect,
    onMouseEnter: onHoverEnter,
    onMouseLeave: onHoverLeave,
    onDragStart: (e: Konva.KonvaEventObject<DragEvent>) => {
      const stage = e.target.getStage();
      if (stage) {
        const container = stage.container();
        if (container) container.style.cursor = "grabbing";
      }
      onDragStart(e);
    },
    onDragMove,
    onDragEnd: (e: Konva.KonvaEventObject<DragEvent>) => {
      const stage = e.target.getStage();
      if (stage) {
        const container = stage.container();
        if (container) container.style.cursor = "grab";
      }
      onDragEnd(e);
    },
    onTransformEnd: (e: Konva.KonvaEventObject<Event>) => {
      // Use e.target (the actual transformed shape) not groupRef (outer wrapper)
      const node = e.target as Konva.Node;
      onTransformEnd(node);
    },
    shadowEnabled: isSelected || isHovered || isDragging || obj.shadow.enabled,
    shadowColor: isSelected ? "#3b82f6" : obj.shadow.color,
    shadowBlur: finalShadowBlur,
    shadowOffsetX: obj.shadow.offsetX + (isDragging ? 2 : 0),
    shadowOffsetY: obj.shadow.offsetY + (isDragging ? 4 : 0),
    shadowOpacity: dragShadowOpacity,
    strokeEnabled: (isSelected || (obj.stroke.width > 0 && obj.stroke.opacity > 0)),
    stroke: isSelected ? "#3b82f6" : obj.stroke.color,
    strokeWidth: isSelected ? Math.max(1.5, obj.stroke.width) : obj.stroke.width,
    strokeOpacity: isSelected ? 0.9 : obj.stroke.opacity,
    dash: dashArray,
    dashEnabled: dashArray.length > 0 && !isSelected,
    scaleX: finalScale,
    scaleY: finalScale,
    offsetX: obj.width / 2,
    offsetY: obj.height / 2,
    ...selectionProps,
  };

  const renderShape = () => {
    switch (obj.type) {
      case "rectangle":
        return (
          <Rect
            {...commonProps}
            fill={fillColor}
            opacity={fillOpacity}
            cornerRadius={0}
          />
        );

      case "rounded-rectangle":
      case "redaction":
        return (
          <Rect
            {...commonProps}
            fill={fillColor}
            opacity={fillOpacity}
            cornerRadius={obj.borderRadius ?? (obj.type === "redaction" ? 0 : 12)}
          />
        );

      case "circle":
        return (
          <Circle
            {...commonProps}
            fill={fillColor}
            opacity={fillOpacity}
            radius={Math.min(obj.width, obj.height) / 2}
            width={undefined}
            height={undefined}
          />
        );

      case "ellipse":
        return (
          <Ellipse
            {...commonProps}
            fill={fillColor}
            opacity={fillOpacity}
            radiusX={obj.width / 2}
            radiusY={obj.height / 2}
            width={undefined}
            height={undefined}
          />
        );

      case "arrow": {
        const angle = obj.arrowDirection ?? 0;
        const rad = (angle * Math.PI) / 180;
        const halfW = obj.width / 2;
        const headSize = obj.arrowHeadSize ?? 12;
        const dx = Math.cos(rad) * halfW;
        const dy = Math.sin(rad) * halfW;
        return (
          <Arrow
            {...commonProps}
            points={[-dx, -dy, dx, dy]}
            fill={obj.stroke.color}
            stroke={obj.stroke.color}
            strokeWidth={obj.stroke.width}
            pointerLength={headSize}
            pointerWidth={headSize * 0.7}
            width={obj.width}
            height={obj.height}
          />
        );
      }

      case "line":
        return (
          <Line
            {...commonProps}
            points={[-obj.width / 2, 0, obj.width / 2, 0]}
            lineCap={obj.lineCap ?? "round"}
            fill={undefined}
            tension={0}
          />
        );

      case "text":
      case "callout":
        return (
          <Group
            {...commonProps}
            shadowEnabled={obj.shadow.enabled}
          >
            {obj.type === "callout" && (
              <Rect
                fill={fillColor}
                opacity={fillOpacity}
                cornerRadius={obj.borderRadius ?? 8}
                width={obj.width}
                height={obj.height}
                stroke={obj.stroke.color}
                strokeWidth={obj.stroke.width}
                x={-obj.width / 2}
                y={-obj.height / 2}
              />
            )}
            <Text
              text={obj.text ?? ""}
              fontSize={obj.typography?.fontSize ?? 24}
              fontFamily={obj.typography?.fontFamily ?? "Inter, sans-serif"}
              fontStyle={obj.typography?.fontStyle === "italic" ? "italic" : "normal"}
              fontWeight={obj.typography?.fontWeight ?? "normal"}
              align={obj.typography?.textAlign ?? "left"}
              lineHeight={obj.typography?.lineHeight ?? 1.4}
              letterSpacing={obj.typography?.letterSpacing ?? 0}
              fill={obj.typography?.color ?? "#ffffff"}
              width={obj.width}
              height={obj.type === "callout" ? obj.height : undefined}
              x={obj.type === "callout" ? -obj.width / 2 + 8 : -obj.width / 2}
              y={obj.type === "callout" ? -obj.height / 2 + 8 : -obj.height / 2}
              padding={obj.type === "text" ? 4 : 0}
            />
            {obj.type === "callout" && obj.calloutAnchor && (
              <Line
                points={calcCalloutTail(obj)}
                stroke={obj.stroke.color}
                strokeWidth={obj.stroke.width}
                listening={false}
              />
            )}
          </Group>
        );

      case "highlight":
        return (
          <Rect
            {...commonProps}
            fill={fillColor}
            opacity={fillOpacity}
            cornerRadius={obj.borderRadius ?? 4}
            strokeEnabled={false}
          />
        );

      case "blur":
        return (
          <Rect
            {...commonProps}
            fill="#000000"
            opacity={0.15}
            stroke={obj.stroke.color}
            strokeWidth={obj.stroke.width}
            dash={[8, 4]}
          />
        );

      case "spotlight":
        return (
          <Circle
            {...commonProps}
            fill="radial-gradient(circle, transparent 60%, rgba(0,0,0,0.7) 100%)"
            shadowEnabled={false}
            radius={Math.min(obj.width, obj.height) / 2}
            width={undefined}
            height={undefined}
            strokeEnabled={false}
          />
        );

      case "magnifier":
        return (
          <Circle
            {...commonProps}
            stroke={obj.stroke.color}
            strokeWidth={obj.stroke.width}
            dash={undefined}
            dashEnabled={false}
            radius={(obj.magnifierRadius ?? 120)}
            width={undefined}
            height={undefined}
            fill="rgba(99, 102, 241, 0.08)"
          />
        );

      case "sticker":
        return (
          <Group {...commonProps}>
            <Text
              text={obj.stickerData?.emoji ?? "\u{1F389}"}
              fontSize={obj.stickerData?.size ?? 64}
              width={obj.width}
              height={obj.height}
              align="center"
              verticalAlign="middle"
              x={-obj.width / 2}
              y={-obj.height / 2}
              listening={false}
            />
          </Group>
        );

      case "freehand":
        if (obj.freehandPath) {
          return (
            <Line
              {...commonProps}
              points={obj.freehandPath.points}
              stroke={obj.freehandPath.brushColor}
              strokeWidth={obj.freehandPath.brushSize}
              tension={obj.freehandPath.smoothing}
              lineCap="round"
              lineJoin="round"
              fill={undefined}
              globalCompositeOperation="source-over"
            />
          );
        }
        return null;

      default:
        return (
          <Rect
            {...commonProps}
            fill={fillColor}
            opacity={fillOpacity}
          />
        );
    }
  };

  return (
    <Group ref={groupRef}>
      {renderShape()}
    </Group>
  );
};

function calcCalloutTail(obj: PresentationObject): number[] {
  const anchor = obj.calloutAnchor;
  if (!anchor) return [];
  const tailLen = anchor.length;
  let startX = 0;
  let startY = 0;
  let endX = 0;
  let endY = 0;

  switch (anchor.side) {
    case "bottom":
      startX = 0; startY = obj.height / 2;
      endX = 0; endY = obj.height / 2 + tailLen;
      break;
    case "top":
      startX = 0; startY = -obj.height / 2;
      endX = 0; endY = -obj.height / 2 - tailLen;
      break;
    case "left":
      startX = -obj.width / 2; startY = 0;
      endX = -obj.width / 2 - tailLen; endY = 0;
      break;
    case "right":
      startX = obj.width / 2; startY = 0;
      endX = obj.width / 2 + tailLen; endY = 0;
      break;
  }

  return [startX, startY, endX, endY];
}
