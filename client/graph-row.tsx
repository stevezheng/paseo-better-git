import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Fragment, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { GitRef } from "../shared/git.ts";
import { RefBadge } from "./controls.tsx";
import { formatCommitDate, groupCommitRefs, laneColor, withAlpha } from "./graph-helpers.ts";
import type { GraphRow } from "./lanes.ts";
import { GraphRowSvg, isWeb, UncommittedGraphSvg, WebColumnResizer, WebRowInteraction } from "./web.ts";

const laneWidth = 14;
export const COMPACT_ROW_HEIGHT = 28;
export const NARROW_ROW_HEIGHT = 48;
export const laneX = (column: number) => 11 + column * laneWidth;

export type ColumnLayout = {
  tier: "wide" | "medium" | "narrow";
  graphWidth: number;
  dateWidth: number;
  authorWidth: number;
  commitWidth: number;
};

export function getMinGraphWidth(columns: number) {
  return Math.max(36, laneX(Math.max(columns, 1)) + 8);
}

export function TableHeader({
  layout,
  colors,
  onResize,
}: {
  layout: ColumnLayout;
  colors: PluginTheme["colors"];
  onResize: (column: "graph" | "date" | "author" | "commit", delta: number) => void;
}) {
  if (layout.tier === "narrow") return null;
  const headerText = {
    color: colors.foregroundMuted,
    fontSize: 11,
    fontWeight: "600" as const,
  };
  return (
    <View
      style={{
        height: 26,
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: colors.surface1,
        borderBottomWidth: 1,
        borderColor: colors.border,
        paddingRight: 8,
      }}
    >
      <View style={{ width: layout.graphWidth, paddingLeft: 10, justifyContent: "center" }}>
        <Text numberOfLines={1} style={headerText}>图谱</Text>
      </View>
      <WebColumnResizer borderColor={colors.border} accentColor={colors.accent} onDelta={(d) => onResize("graph", d)} />
      <View style={{ flex: 1, minWidth: 120, paddingHorizontal: 6, justifyContent: "center" }}>
        <Text numberOfLines={1} style={headerText}>提交说明</Text>
      </View>
      <WebColumnResizer borderColor={colors.border} accentColor={colors.accent} onDelta={(d) => onResize("date", d)} />
      <View style={{ width: layout.dateWidth, paddingHorizontal: 6, justifyContent: "center" }}>
        <Text numberOfLines={1} style={headerText}>日期</Text>
      </View>
      {layout.tier === "wide" && (
        <>
          <WebColumnResizer borderColor={colors.border} accentColor={colors.accent} onDelta={(d) => onResize("author", d)} />
          <View style={{ width: layout.authorWidth, paddingHorizontal: 6, justifyContent: "center" }}>
            <Text numberOfLines={1} style={headerText}>作者</Text>
          </View>
        </>
      )}
      <WebColumnResizer borderColor={colors.border} accentColor={colors.accent} onDelta={(d) => onResize("commit", d)} />
      <View style={{ width: layout.commitWidth, paddingHorizontal: 6, justifyContent: "center" }}>
        <Text numberOfLines={1} style={headerText}>提交</Text>
      </View>
    </View>
  );
}

/**
 * Virtual top row representing uncommitted working-tree changes (just like VS Code Git Graph).
 */
export function UncommittedRow({
  changed,
  untracked,
  headColumn,
  layout,
  colors,
  selected,
  onPress,
  children,
}: {
  changed: number;
  untracked: number;
  headColumn: number;
  layout: ColumnLayout;
  colors: PluginTheme["colors"];
  selected: boolean;
  onPress: () => void;
  children?: ReactNode;
}) {
  const rowHeight = layout.tier === "narrow" ? 36 : COMPACT_ROW_HEIGHT;
  const total = changed + untracked;
  const surfaceBg = selected ? withAlpha(colors.accent, 0.14) : colors.surface0;
  const hasDetails = children != null;
  const cx = laneX(headColumn);

  return (
    <View style={{ backgroundColor: surfaceBg, borderBottomWidth: 1, borderColor: withAlpha(colors.border, 0.5) }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected, expanded: hasDetails }}
        onPress={onPress}
        style={(state) => {
          const hovered = "hovered" in state && Boolean(state.hovered);
          return {
            height: rowHeight,
            flexDirection: "row",
            alignItems: "center",
            paddingRight: 8,
            backgroundColor: selected
              ? withAlpha(colors.accent, 0.16)
              : hovered
                ? colors.surface1
                : "transparent",
          };
        }}
      >
        <View pointerEvents="none" style={{ width: layout.graphWidth, height: rowHeight }}>
          {isWeb ? (
            <UncommittedGraphSvg
              width={layout.graphWidth}
              height={rowHeight}
              column={headColumn}
              laneX={laneX}
              surfaceColor={selected ? colors.surface1 : colors.surface0}
              mutedColor={colors.foregroundMuted}
            />
          ) : (
            <>
              <View
                style={{
                  position: "absolute",
                  left: cx - 1,
                  top: rowHeight / 2,
                  height: rowHeight / 2,
                  width: 2,
                  backgroundColor: colors.foregroundMuted,
                  opacity: 0.65,
                }}
              />
              <View
                style={{
                  position: "absolute",
                  left: cx - 4,
                  top: rowHeight / 2 - 4,
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  borderWidth: 1.5,
                  borderColor: colors.foregroundMuted,
                  backgroundColor: colors.surface0,
                }}
              />
            </>
          )}
        </View>
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 6 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 3,
              paddingHorizontal: 5,
              height: 18,
              borderRadius: 4,
              borderWidth: 1,
              borderColor: withAlpha(colors.statusWarning, 0.6),
              backgroundColor: withAlpha(colors.statusWarning, 0.15),
            }}
          >
            <Icon name="FilePenLine" size={10} color={colors.statusWarning} />
            <Text style={{ fontSize: 11, fontWeight: "600", color: colors.statusWarning }}>
              未提交改动 ({total})
            </Text>
          </View>
          <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 12, fontStyle: "italic", flexShrink: 1 }}>
            {changed > 0 ? `${changed} 个已跟踪` : ""}
            {changed > 0 && untracked > 0 ? " · " : ""}
            {untracked > 0 ? `${untracked} 个未跟踪` : ""}
          </Text>
        </View>
        {layout.tier !== "narrow" && (
          <View style={{ width: layout.dateWidth, paddingHorizontal: 6 }}>
            <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>工作区</Text>
          </View>
        )}
        {layout.tier === "wide" && (
          <View style={{ width: layout.authorWidth, paddingHorizontal: 6 }}>
            <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>*</Text>
          </View>
        )}
        {layout.tier !== "narrow" && (
          <View style={{ width: layout.commitWidth, paddingHorizontal: 6 }}>
            <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 11.5, fontFamily: "monospace" }}>*</Text>
          </View>
        )}
      </Pressable>
      {hasDetails && (
        <View style={{ flexDirection: "row", backgroundColor: colors.surface1 }}>
          <View pointerEvents="none" style={{ width: layout.graphWidth }}>
            <View
              style={{
                position: "absolute",
                left: cx - 1,
                top: 0,
                height: "100%",
                width: 2,
                backgroundColor: colors.foregroundMuted,
                opacity: 0.45,
              }}
            />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>{children}</View>
        </View>
      )}
    </View>
  );
}

export function CommitRow({
  row,
  selected,
  isBase,
  isSearchHit,
  isActiveSearchHit,
  refs,
  head,
  currentBranch,
  uncommittedAbove,
  layout,
  colors,
  onPress,
  onModifierClick,
  onContextMenu,
  onLongPress,
  onCopyHash,
  onRefPress,
  children,
}: {
  row: GraphRow;
  selected: boolean;
  isBase: boolean;
  isSearchHit: boolean;
  isActiveSearchHit: boolean;
  refs: readonly GitRef[];
  head: boolean;
  currentBranch: string | null | undefined;
  uncommittedAbove: boolean;
  layout: ColumnLayout;
  colors: PluginTheme["colors"];
  onPress: () => void;
  onModifierClick: () => void;
  onContextMenu: (pos: { x: number; y: number }) => void;
  onLongPress: () => void;
  onCopyHash: (oid: string) => void;
  onRefPress: (ref: GitRef) => void;
  children?: ReactNode;
}) {
  const narrow = layout.tier === "narrow";
  const rowHeight = narrow ? NARROW_ROW_HEIGHT : COMPACT_ROW_HEIGHT;
  const middle = rowHeight / 2;
  const dotTint = laneColor(row.dot.color);
  const pills = groupCommitRefs(refs, head, currentBranch);
  const hasDetails = children != null;

  const baseBg = selected
    ? withAlpha(colors.accent, 0.16)
    : isActiveSearchHit
      ? withAlpha(colors.statusWarning, 0.22)
      : isSearchHit
        ? withAlpha(colors.statusWarning, 0.09)
        : colors.surface0;

  const vertical = (column: number, top: number, height: number | `${number}%`, tint: string) => (
    <View style={{ position: "absolute", left: laneX(column) - 1, top, height, width: 2, backgroundColor: tint }} />
  );
  const horizontal = (from: number, to: number, tint: string) => from === to ? null : (
    <View
      style={{
        position: "absolute",
        top: middle - 1,
        left: laneX(Math.min(from, to)) - 1,
        width: Math.abs(from - to) * laneWidth + 2,
        height: 2,
        backgroundColor: tint,
      }}
    />
  );

  const continuationLanes = Array.from(
    new Map([...row.through, ...row.parents].map((edge) => [edge.to, edge.color])),
  );

  const graphCell = (
    <View pointerEvents="none" style={{ width: layout.graphWidth, height: rowHeight }}>
      {isWeb ? (
        <GraphRowSvg
          row={row}
          width={layout.graphWidth}
          height={rowHeight}
          laneX={laneX}
          head={head}
          uncommittedAbove={uncommittedAbove}
          surfaceColor={selected ? colors.surface1 : colors.surface0}
        />
      ) : (
        <>
          {row.through.map((edge) => (
            <Fragment key={edge.from}>
              {vertical(edge.from, 0, middle, laneColor(edge.color))}
              {horizontal(edge.from, edge.to, laneColor(edge.color))}
              {vertical(edge.to, middle, middle, laneColor(edge.color))}
            </Fragment>
          ))}
          {row.hasIncoming && vertical(row.dot.column, 0, middle, dotTint)}
          {row.parents.map((edge) => (
            <Fragment key={edge.to}>
              {horizontal(edge.from, edge.to, laneColor(edge.color))}
              {vertical(edge.to, middle, middle, laneColor(edge.color))}
            </Fragment>
          ))}
          <View
            style={{
              position: "absolute",
              left: laneX(row.dot.column) - (head ? 5 : 4),
              top: middle - (head ? 5 : 4),
              width: head ? 10 : 8,
              height: head ? 10 : 8,
              borderRadius: 5,
              borderWidth: head ? 2 : 0,
              borderColor: dotTint,
              backgroundColor: head ? colors.surface0 : dotTint,
            }}
          />
        </>
      )}
    </View>
  );

  const pillElements = pills.map((pill) => (
    <RefBadge
      key={pill.id}
      pill={pill}
      laneTint={dotTint}
      colors={colors}
      onPress={pill.primaryRef ? () => onRefPress(pill.primaryRef!) : undefined}
    />
  ));

  const basePill = isBase ? (
    <View
      style={{
        paddingHorizontal: 5,
        height: 17,
        borderRadius: 3,
        justifyContent: "center",
        backgroundColor: withAlpha(colors.accent, 0.24),
        borderWidth: 1,
        borderColor: colors.accent,
      }}
    >
      <Text style={{ fontSize: 10, fontWeight: "700", color: colors.accent }}>基准</Text>
    </View>
  ) : null;

  return (
    <WebRowInteraction onContextMenu={onContextMenu} onModifierClick={onModifierClick}>
      <View style={{ backgroundColor: baseBg }}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected, expanded: hasDetails }}
          onPress={onPress}
          onLongPress={onLongPress}
          style={(state) => {
            const hovered = "hovered" in state && Boolean(state.hovered);
            return {
              minHeight: rowHeight,
              flexDirection: "row",
              alignItems: "center",
              paddingRight: 8,
              backgroundColor: selected
                ? withAlpha(colors.accent, 0.16)
                : hovered
                  ? colors.surface1
                  : "transparent",
            };
          }}
        >
          {graphCell}
          {narrow ? (
            <View style={{ flex: 1, minWidth: 0, paddingVertical: 5, paddingHorizontal: 6, gap: 3 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                {basePill}
                {pillElements.slice(0, 2)}
                <Text
                  numberOfLines={1}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    color: colors.foreground,
                    fontSize: 12.5,
                    fontWeight: head ? "700" : "400",
                  }}
                >
                  {row.commit.subject || "（无提交说明）"}
                </Text>
              </View>
              <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 11 }}>
                {row.commit.oid.slice(0, 7)} · {row.commit.author} · {formatCommitDate(row.commit.date)}
              </Text>
            </View>
          ) : (
            <>
              <View
                style={{
                  flex: 1,
                  minWidth: 120,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingHorizontal: 6,
                  overflow: "hidden",
                }}
              >
                {basePill}
                {pillElements}
                <Text
                  numberOfLines={1}
                  style={{
                    flex: 1,
                    minWidth: 40,
                    color: colors.foreground,
                    fontSize: 12.5,
                    fontWeight: head ? "700" : "400",
                  }}
                >
                  {row.commit.subject || "（无提交说明）"}
                </Text>
              </View>
              <View style={{ width: layout.dateWidth, paddingHorizontal: 6 }}>
                <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>
                  {formatCommitDate(row.commit.date)}
                </Text>
              </View>
              {layout.tier === "wide" && (
                <View style={{ width: layout.authorWidth, paddingHorizontal: 6 }}>
                  <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                    {row.commit.author}
                  </Text>
                </View>
              )}
              <View style={{ width: layout.commitWidth, paddingHorizontal: 6 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`复制提交哈希 ${row.commit.oid.slice(0, 7)}`}
                  onPress={(event) => {
                    event.stopPropagation?.();
                    onCopyHash(row.commit.oid);
                  }}
                  style={(state) => ({
                    alignSelf: "flex-start",
                    paddingHorizontal: 4,
                    paddingVertical: 1,
                    borderRadius: 3,
                    backgroundColor: "hovered" in state && state.hovered ? colors.surface2 : "transparent",
                  })}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      color: head ? colors.accent : colors.foregroundMuted,
                      fontSize: 11.5,
                      fontFamily: "monospace",
                      fontWeight: head ? "600" : "400",
                    }}
                  >
                    {row.commit.oid.slice(0, 7)}
                  </Text>
                </Pressable>
              </View>
            </>
          )}
        </Pressable>
        {hasDetails && (
          <View
            style={{
              flexDirection: "row",
              backgroundColor: colors.surface1,
              borderTopWidth: 1,
              borderBottomWidth: 1,
              borderColor: colors.border,
            }}
          >
            <View pointerEvents="none" style={{ width: layout.graphWidth }}>
              {continuationLanes.map(([to, tint]) => (
                <Fragment key={to}>{vertical(to, 0, "100%", laneColor(tint))}</Fragment>
              ))}
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>{children}</View>
          </View>
        )}
      </View>
    </WebRowInteraction>
  );
}
