import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { createElement, useEffect, useState, type ReactNode } from "react";
import { Platform, Text, View } from "react-native";
import { laneColor, withAlpha } from "./graph-helpers.ts";
import type { GraphRow } from "./lanes.ts";

export const isWeb = Platform.OS === "web";

type WebPointerEvent = {
  clientX: number;
  clientY: number;
  metaKey?: boolean;
  ctrlKey?: boolean;
  button?: number;
  preventDefault(): void;
  stopPropagation(): void;
};

type WebKeyEvent = {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  target?: { tagName?: string; isContentEditable?: boolean } | null;
  preventDefault(): void;
};

type WebGlobal = {
  innerWidth?: number;
  innerHeight?: number;
  addEventListener?(type: string, listener: (event: any) => void, options?: boolean): void;
  removeEventListener?(type: string, listener: (event: any) => void, options?: boolean): void;
};

function webGlobal(): WebGlobal | null {
  if (!isWeb) return null;
  return globalThis as unknown as WebGlobal;
}

/**
 * Smooth Bézier SVG commit-graph cell for web/desktop (Electron).
 * Returns null on iOS/Android so callers fall back to React Native Views.
 */
export function GraphRowSvg({
  row,
  width,
  height,
  laneX,
  head,
  uncommittedAbove,
  surfaceColor,
}: {
  row: GraphRow;
  width: number;
  height: number;
  laneX: (column: number) => number;
  head: boolean;
  uncommittedAbove: boolean;
  surfaceColor: string;
}) {
  if (!isWeb) return null;
  const mid = height / 2;
  const dotX = laneX(row.dot.column);
  const dotTint = laneColor(row.dot.color);
  const isMerge = row.commit.parents.length > 1;
  const elements: ReactNode[] = [];

  // 1. Passing lanes (top -> bottom with smooth S-curve when shifting columns)
  for (const edge of row.through) {
    const x1 = laneX(edge.from);
    const x2 = laneX(edge.to);
    const tint = laneColor(edge.color);
    const d = x1 === x2
      ? `M ${x1} 0 L ${x2} ${height}`
      : `M ${x1} 0 C ${x1} ${height * 0.55}, ${x2} ${height * 0.45}, ${x2} ${height}`;
    elements.push(
      createElement("path", {
        key: `t-${edge.from}-${edge.to}`,
        d,
        fill: "none",
        stroke: tint,
        strokeWidth: 2,
        strokeLinecap: "round",
      }),
    );
  }

  // 2. Incoming segment into commit dot (or dashed connector from Uncommitted Changes row)
  if (row.hasIncoming) {
    elements.push(
      createElement("line", {
        key: "in",
        x1: dotX,
        y1: 0,
        x2: dotX,
        y2: mid,
        stroke: dotTint,
        strokeWidth: 2,
      }),
    );
  } else if (uncommittedAbove) {
    elements.push(
      createElement("line", {
        key: "uncommitted-in",
        x1: dotX,
        y1: 0,
        x2: dotX,
        y2: mid,
        stroke: "#8b949e",
        strokeWidth: 1.75,
        strokeDasharray: "3 2.5",
      }),
    );
  }

  // 3. Outgoing segments to parents (smooth cubic Bézier curves for forks & merges)
  for (const edge of row.parents) {
    const x1 = laneX(edge.from);
    const x2 = laneX(edge.to);
    const tint = laneColor(edge.color);
    const d = x1 === x2
      ? `M ${x1} ${mid} L ${x2} ${height}`
      : `M ${x1} ${mid} C ${x1} ${height}, ${x2} ${mid}, ${x2} ${height}`;
    elements.push(
      createElement("path", {
        key: `p-${edge.from}-${edge.to}`,
        d,
        fill: "none",
        stroke: tint,
        strokeWidth: 2,
        strokeLinecap: "round",
      }),
    );
  }

  // 4. Commit dot (HEAD ring, Merge hollow dot, or Standard filled dot with halo)
  if (head) {
    elements.push(
      createElement("circle", {
        key: "head-ring",
        cx: dotX,
        cy: mid,
        r: 5.2,
        fill: surfaceColor,
        stroke: dotTint,
        strokeWidth: 2.2,
      }),
    );
    elements.push(
      createElement("circle", {
        key: "head-core",
        cx: dotX,
        cy: mid,
        r: 2.1,
        fill: dotTint,
      }),
    );
  } else if (isMerge) {
    elements.push(
      createElement("circle", {
        key: "merge-dot",
        cx: dotX,
        cy: mid,
        r: 4.3,
        fill: surfaceColor,
        stroke: dotTint,
        strokeWidth: 2,
      }),
    );
  } else {
    elements.push(
      createElement("circle", {
        key: "dot",
        cx: dotX,
        cy: mid,
        r: 4,
        fill: dotTint,
        stroke: surfaceColor,
        strokeWidth: 1.4,
      }),
    );
  }

  return createElement(
    "svg",
    {
      width,
      height,
      viewBox: `0 0 ${width} ${height}`,
      style: { display: "block", overflow: "visible", flexShrink: 0 },
      "aria-hidden": true,
    },
    ...elements,
  );
}

/**
 * Dashed graph cell for the virtual "Uncommitted Changes" top row on web/desktop.
 */
export function UncommittedGraphSvg({
  width,
  height,
  column,
  laneX,
  surfaceColor,
  mutedColor,
}: {
  width: number;
  height: number;
  column: number;
  laneX: (col: number) => number;
  surfaceColor: string;
  mutedColor: string;
}) {
  if (!isWeb) return null;
  const mid = height / 2;
  const cx = laneX(column);
  return createElement(
    "svg",
    {
      width,
      height,
      viewBox: `0 0 ${width} ${height}`,
      style: { display: "block", overflow: "visible", flexShrink: 0 },
      "aria-hidden": true,
    },
    createElement("line", {
      x1: cx,
      y1: mid,
      x2: cx,
      y2: height,
      stroke: mutedColor,
      strokeWidth: 1.75,
      strokeDasharray: "3 2.5",
    }),
    createElement("circle", {
      cx,
      cy: mid,
      r: 4.4,
      fill: surfaceColor,
      stroke: mutedColor,
      strokeWidth: 1.8,
      strokeDasharray: "2.2 1.6",
    }),
  );
}

/**
 * Wraps a commit row on desktop/web to intercept right-click context menus and Cmd/Ctrl+Click comparison.
 * Transparent pass-through on native platforms.
 */
export function WebRowInteraction({
  children,
  onContextMenu,
  onModifierClick,
}: {
  children: ReactNode;
  onContextMenu?: (pos: { x: number; y: number }) => void;
  onModifierClick?: () => void;
}) {
  if (!isWeb) return children;
  return createElement(
    "div",
    {
      style: { display: "flex", flexDirection: "column", width: "100%", userSelect: "none" },
      onContextMenu: onContextMenu
        ? (event: WebPointerEvent) => {
          event.preventDefault();
          event.stopPropagation();
          onContextMenu({ x: event.clientX, y: event.clientY });
        }
        : undefined,
      onClickCapture: onModifierClick
        ? (event: WebPointerEvent) => {
          if (event.metaKey || event.ctrlKey) {
            event.preventDefault();
            event.stopPropagation();
            onModifierClick();
          }
        }
        : undefined,
    },
    children,
  );
}

/**
 * Draggable column-width resizer handle for desktop/web table headers.
 * Renders nothing on native platforms.
 */
export function WebColumnResizer({
  borderColor,
  accentColor,
  onDelta,
}: {
  borderColor: string;
  accentColor: string;
  onDelta: (deltaPx: number) => void;
}) {
  const [active, setActive] = useState(false);
  if (!isWeb) return null;

  const startDrag = (event: WebPointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const g = webGlobal();
    if (!g?.addEventListener || !g?.removeEventListener) return;
    let lastX = event.clientX;
    setActive(true);
    const onMove = (moveEvent: WebPointerEvent) => {
      const dx = moveEvent.clientX - lastX;
      if (dx !== 0) {
        lastX = moveEvent.clientX;
        onDelta(dx);
      }
    };
    const onUp = () => {
      setActive(false);
      g.removeEventListener?.("mousemove", onMove);
      g.removeEventListener?.("mouseup", onUp);
    };
    g.addEventListener("mousemove", onMove);
    g.addEventListener("mouseup", onUp);
  };

  return createElement(
    "div",
    {
      onMouseDown: startDrag,
      onMouseEnter: () => setActive(true),
      onMouseLeave: () => setActive(false),
      style: {
        width: 7,
        alignSelf: "stretch",
        cursor: "col-resize",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      },
      title: "拖拽调整列宽",
    },
    createElement("div", {
      style: {
        width: active ? 2 : 1,
        height: "65%",
        backgroundColor: active ? accentColor : borderColor,
        borderRadius: 1,
      },
    }),
  );
}

export type ContextMenuItem =
  | {
    id: string;
    label: string;
    icon?: string;
    shortcut?: string;
    disabled?: boolean;
    danger?: boolean;
    onSelect: () => void;
  }
  | {
    id: string;
    separator: true;
  };

/**
 * VS Code-styled floating context menu at mouse coordinates on desktop/web.
 * Returns null on native (callers render a Modal action sheet fallback).
 */
export function WebFloatingMenu({
  position,
  items,
  colors,
  onClose,
}: {
  position: { x: number; y: number } | null;
  items: readonly ContextMenuItem[];
  colors: PluginTheme["colors"];
  onClose: () => void;
}) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  useEffect(() => {
    if (!isWeb || !position) return;
    const g = webGlobal();
    if (!g?.addEventListener) return;
    const onKey = (event: WebKeyEvent) => {
      if (event.key === "Escape") onClose();
    };
    g.addEventListener("keydown", onKey);
    return () => g.removeEventListener?.("keydown", onKey);
  }, [position, onClose]);

  if (!isWeb || !position) return null;

  const g = webGlobal();
  const menuWidth = 232;
  const estHeight = items.reduce((sum, item) => sum + ("separator" in item ? 9 : 30), 12);
  const maxX = Math.max(8, (g?.innerWidth ?? 1200) - menuWidth - 10);
  const maxY = Math.max(8, (g?.innerHeight ?? 800) - estHeight - 10);
  const left = Math.min(Math.max(8, position.x), maxX);
  const top = Math.min(Math.max(8, position.y), maxY);

  return createElement(
    "div",
    {
      style: {
        position: "fixed",
        inset: 0,
        zIndex: 9999,
      },
      onMouseDown: (event: WebPointerEvent) => {
        event.stopPropagation();
        onClose();
      },
      onContextMenu: (event: WebPointerEvent) => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      },
    },
    createElement(
      "div",
      {
        role: "menu",
        style: {
          position: "fixed",
          left,
          top,
          width: menuWidth,
          padding: 4,
          borderRadius: 7,
          backgroundColor: colors.surface1,
          border: `1px solid ${colors.border}`,
          boxShadow: "0 10px 30px rgba(0, 0, 0, 0.42)",
          display: "flex",
          flexDirection: "column",
          gap: 1,
        },
        onMouseDown: (event: WebPointerEvent) => event.stopPropagation(),
      },
      ...items.map((item) => {
        if ("separator" in item) {
          return createElement("div", {
            key: item.id,
            style: {
              height: 1,
              backgroundColor: colors.border,
              margin: "4px 6px",
            },
          });
        }
        const isHovered = hoveredId === item.id && !item.disabled;
        const fg = item.disabled
          ? colors.foregroundMuted
          : item.danger
            ? colors.statusDanger
            : isHovered
              ? colors.accentForeground
              : colors.foreground;
        return createElement(
          "div",
          {
            key: item.id,
            role: "menuitem",
            onMouseEnter: () => setHoveredId(item.id),
            onMouseLeave: () => setHoveredId((curr) => (curr === item.id ? null : curr)),
            onClick: (event: WebPointerEvent) => {
              event.stopPropagation();
              if (item.disabled) return;
              onClose();
              item.onSelect();
            },
            style: {
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              padding: "6px 8px",
              borderRadius: 5,
              cursor: item.disabled ? "default" : "pointer",
              opacity: item.disabled ? 0.45 : 1,
              backgroundColor: isHovered ? colors.accent : "transparent",
            },
          },
          createElement(
            View,
            { style: { width: 15, alignItems: "center" } },
            item.icon ? createElement(Icon, { name: item.icon, size: 13, color: fg }) : null,
          ),
          createElement(
            Text,
            { numberOfLines: 1, style: { flex: 1, fontSize: 12, color: fg } },
            item.label,
          ),
          item.shortcut
            ? createElement(
              Text,
              {
                style: {
                  fontSize: 11,
                  color: isHovered ? withAlpha(colors.accentForeground, 0.8) : colors.foregroundMuted,
                },
              },
              item.shortcut,
            )
            : null,
        );
      }),
    ),
  );
}

/**
 * Keyboard navigation for desktop/web Git Graph panel:
 * ArrowUp/ArrowDown navigate rows, Enter toggles details, Escape closes overlays, Cmd/Ctrl+F opens Find.
 */
export function useWebKeyboardShortcuts(handlers: {
  enabled: boolean;
  onMove: (delta: -1 | 1) => void;
  onEnter: () => void;
  onEscape: () => void;
  onFind: () => void;
}) {
  useEffect(() => {
    if (!isWeb || !handlers.enabled) return;
    const g = webGlobal();
    if (!g?.addEventListener) return;
    const onKeyDown = (event: WebKeyEvent) => {
      const tag = event.target?.tagName?.toUpperCase();
      const editing = tag === "INPUT" || tag === "TEXTAREA" || Boolean(event.target?.isContentEditable);
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        handlers.onFind();
        return;
      }
      if (event.key === "Escape") {
        handlers.onEscape();
        return;
      }
      if (editing) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        handlers.onMove(1);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        handlers.onMove(-1);
      } else if (event.key === "Enter") {
        event.preventDefault();
        handlers.onEnter();
      }
    };
    g.addEventListener("keydown", onKeyDown);
    return () => g.removeEventListener?.("keydown", onKeyDown);
  }, [handlers.enabled, handlers.onMove, handlers.onEnter, handlers.onEscape, handlers.onFind]);
}
