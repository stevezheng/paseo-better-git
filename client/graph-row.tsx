import { Fragment, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import type { GitRef } from "../shared/git.ts";
import type { GraphRow } from "./lanes.ts";

const laneWidth = 14;
const rowHeight = 56;
const middle = rowHeight / 2;
const laneX = (column: number) => 10 + column * laneWidth;

export function CommitRow({ row, selected, refs, head, colors, graphWidth, onPress, children }: {
  row: GraphRow;
  selected: boolean;
  refs: readonly GitRef[];
  head: boolean;
  colors: PluginTheme["colors"];
  graphWidth: number;
  onPress: () => void;
  children?: ReactNode;
}) {
  const palette = [colors.accent, colors.statusSuccess, colors.statusWarning, colors.statusDanger, colors.foregroundMuted];
  const color = (index: number) => palette[index % palette.length];
  const vertical = (column: number, top: number, height: number | `${number}%`, tint: string) => (
    <View style={{ position: "absolute", left: laneX(column), top, height, width: 2, backgroundColor: tint }} />
  );
  const horizontal = (from: number, to: number, tint: string) => from === to ? null : (
    <View style={{
      position: "absolute", top: middle, left: laneX(Math.min(from, to)),
      width: Math.abs(from - to) * laneWidth + 2, height: 2, backgroundColor: tint,
    }} />
  );
  const dotColor = color(row.dot.color);
  const hasDetails = children != null;
  return (
    <View style={{ backgroundColor: selected ? colors.surface1 : colors.surface0 }}>
      <Pressable accessibilityRole="button" accessibilityState={{ selected, expanded: hasDetails }}
        onPress={onPress} style={{ minHeight: rowHeight, flexDirection: "row", alignItems: "center" }}>
        <View pointerEvents="none" style={{ width: graphWidth, height: rowHeight }}>
          {row.through.map((edge) => (
            <Fragment key={edge.from}>
              {vertical(edge.from, 0, middle, color(edge.color))}
              {horizontal(edge.from, edge.to, color(edge.color))}
              {vertical(edge.to, middle, middle, color(edge.color))}
            </Fragment>
          ))}
          {row.hasIncoming && vertical(row.dot.column, 0, middle, dotColor)}
          {row.parents.map((edge) => (
            <Fragment key={edge.to}>
              {horizontal(edge.from, edge.to, color(edge.color))}
              {vertical(edge.to, middle, middle, color(edge.color))}
            </Fragment>
          ))}
          <View style={{
            position: "absolute", left: laneX(row.dot.column) - 3, top: middle - 3,
            width: 8, height: 8, borderRadius: 4, backgroundColor: dotColor,
          }} />
        </View>
        <View style={{ flex: 1, minWidth: 0, paddingRight: 12, gap: 4 }}>
          <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 13, fontWeight: head ? "700" : "500" }}>
            {row.commit.subject || "（无提交说明）"}
          </Text>
          <Text numberOfLines={1} style={{ color: head ? colors.accent : colors.foregroundMuted, fontSize: 11 }}>
            {[row.commit.oid.slice(0, 8), row.commit.author, row.commit.date.slice(0, 10),
              ...(head ? ["HEAD"] : []), ...refs.map((ref) => ref.kind === "tag" ? `标签 ${ref.label}` : ref.label)].join(" · ")}
          </Text>
        </View>
      </Pressable>
      {hasDetails && (
        <View style={{ flexDirection: "row" }}>
          <View pointerEvents="none" style={{ width: graphWidth }}>
            {Array.from(new Map([...row.through, ...row.parents].map((edge) => [edge.to, edge.color])), ([to, tint]) => (
              <Fragment key={to}>{vertical(to, 0, "100%", color(tint))}</Fragment>
            ))}
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>{children}</View>
        </View>
      )}
    </View>
  );
}

export function getGraphWidth(columns: number) {
  return laneX(columns);
}
