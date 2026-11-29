import { type PluginWorkspacePanelProps, useRpc, useTabState, useWorkspace } from "@getpaseo/plugin/client";
import { FlatList, Icon, Modal, ScrollView } from "@getpaseo/plugin/client/ui";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { z } from "zod";
import { type GitRef, type HistoryCursor, type Scope, oidSchema, scopeSchema, workspaceGraph } from "../shared/git.ts";
import { CommitRow, getGraphWidth } from "./graph-row.tsx";
import { layoutGraph } from "./lanes.ts";

const tabSchema = z.object({
  scope: scopeSchema,
  preview: z.string().nullable(),
  selected: oidSchema.nullable(),
});
const initialTab = { scope: "local", preview: null, selected: null } as const;
const scopes: Record<Scope, string> = { branch: "当前分支", local: "本地分支", all: "全部引用" };

export function GitPanel({ workspaceId, host, tab, theme }: PluginWorkspacePanelProps) {
  const { colors } = theme;
  const kind = useWorkspace(workspaceId, ({ projectKind }) => projectKind);
  const [state, setState] = useTabState(tab, tabSchema, initialTab);
  const [showBranches, setShowBranches] = useState(false);
  const [width, setWidth] = useState(0);
  const visible = useRef<boolean | null>(null);
  const read = useRpc(workspaceGraph);
  const { scope, preview, selected } = state;
  const graph = useInfiniteQuery({
    queryKey: ["better-git", host.id, workspaceId, scope, preview],
    enabled: kind === "git",
    initialPageParam: null as HistoryCursor | null,
    queryFn: ({ pageParam }) => read({ workspaceId, scope, preview, cursor: pageParam }),
    getNextPageParam: (page) => page.next,
    refetchOnMount: "always",
    retry: false,
  });
  const snapshot = graph.data?.pages[0]?.snapshot;
  const rows = useMemo(() => layoutGraph(graph.data?.pages.flatMap((page) => page.commits) ?? []), [graph.data]);
  const graphWidth = getGraphWidth(rows.reduce((columns, row) => Math.max(columns, row.width), 1));
  const refsByOid = useMemo(() => {
    const result = new Map<string, GitRef[]>();
    for (const ref of snapshot?.refs ?? []) {
      const refs = result.get(ref.oid) ?? [];
      refs.push(ref);
      result.set(ref.oid, refs);
    }
    return result;
  }, [snapshot]);
  const branch = snapshot?.branch ?? (snapshot?.head ? `HEAD ${snapshot.head.slice(0, 8)}` : "当前分支");
  const previewRef = snapshot?.refs.find((ref) => ref.name === preview);
  const refresh = () => void graph.refetch();
  const labelStyle = { color: colors.foregroundMuted, fontSize: 12 };

  const list = (
    <FlatList
      style={{ flex: 1, minWidth: graphWidth + 160 }}
      data={rows}
      keyExtractor={({ commit }) => commit.oid}
      extraData={selected}
      renderItem={({ item }) => (
        <CommitRow row={item} graphWidth={graphWidth} colors={colors} refs={refsByOid.get(item.commit.oid) ?? []}
          head={item.commit.oid === snapshot?.head} selected={item.commit.oid === selected}
          onPress={() => setState({ ...state, selected: selected === item.commit.oid ? null : item.commit.oid })}
        />
      )}
      onEndReached={() => {
        if (graph.hasNextPage && !graph.isFetching && !graph.isFetchNextPageError) {
          void graph.fetchNextPage();
        }
      }}
      onEndReachedThreshold={0.25}
      ListEmptyComponent={graph.isPending ? <ActivityIndicator color={colors.accent} /> : (
        <Text style={{ ...labelStyle, padding: 12 }}>{graph.isError ? "无法读取提交" : "此范围没有提交"}</Text>
      )}
      ListFooterComponent={graph.isFetchingNextPage ? <ActivityIndicator color={colors.accent} /> : graph.hasNextPage ? (
        <GitButton colors={colors} label={graph.isFetchNextPageError ? "重试加载" : "加载更早提交"}
          disabled={graph.isFetching} onPress={() => void graph.fetchNextPage()} />
      ) : null}
    />
  );

  return (
    <View
      style={{ flex: 1, backgroundColor: colors.surface0 }}
      onLayout={({ nativeEvent: { layout } }) => {
        const shown = layout.width > 0 && layout.height > 0;
        if (kind === "git" && shown && visible.current === false) refresh();
        visible.current = shown;
        if (shown) setWidth(layout.width);
      }}
    >
      <View style={{ padding: 10, gap: 8, borderBottomWidth: 1, borderColor: colors.border }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          <GitButton colors={colors} label={branch} icon="GitBranch"
            disabled={!snapshot} onPress={() => setShowBranches(true)} />
          <GitButton colors={colors} label="刷新" icon="RefreshCw" disabled={kind !== "git" || graph.isFetching}
            onPress={refresh} />
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
          {(Object.keys(scopes) as Scope[]).map((value) => (
            <GitButton key={value} colors={colors} label={scopes[value]} selected={!preview && scope === value}
              onPress={() => setState({ ...state, scope: value, preview: null })} />
          ))}
        </View>
        {preview && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text style={{ ...labelStyle, flexShrink: 1 }} numberOfLines={1}>
              {previewRef ? `预览 ${previewRef.label}` : "预览分支不可用"}
            </Text>
            <GitButton colors={colors} label="退出预览" onPress={() => setState({ ...state, preview: null })} />
          </View>
        )}
        {snapshot && (
          <Text style={labelStyle}>
            {snapshot.changed || snapshot.untracked
              ? `未提交改动 · ${snapshot.changed} 个已跟踪 · ${snapshot.untracked} 个未跟踪`
              : "工作区干净"} · 已加载 {rows.length} 条提交
          </Text>
        )}
        {graph.error && <Text accessibilityRole="alert" style={{ ...labelStyle, color: colors.statusDanger }}>{graph.error.message}</Text>}
      </View>
      {kind === "git" ? (
        <ScrollView horizontal contentContainerStyle={{ width: Math.max(width, graphWidth + 160) }}>
          {list}
        </ScrollView>
      ) : <Text style={{ ...labelStyle, padding: 12 }}>此工作区没有可用的 Git 仓库。</Text>}
      <Modal open={showBranches} title="预览分支" onOpenChange={setShowBranches}>
        <Modal.Content>
          {(snapshot?.refs ?? []).filter((ref) => ref.kind !== "tag").map((ref) => (
            <GitButton key={ref.name} colors={colors} label={ref.label} selected={preview === ref.name}
              onPress={() => {
                setState({ ...state, preview: ref.name });
                setShowBranches(false);
              }} />
          ))}
        </Modal.Content>
      </Modal>
    </View>
  );
}

export function GitButton({ colors, label, icon, selected, disabled, onPress }: {
  colors: PluginWorkspacePanelProps["theme"]["colors"];
  label: string;
  icon?: string;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const tint = selected ? colors.accentForeground : colors.foreground;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 8, paddingVertical: 6,
        maxWidth: "100%", borderRadius: 5, opacity: disabled ? 0.45 : 1,
        backgroundColor: selected ? colors.accent : colors.surface1 }}>
      {icon && <Icon name={icon} size={14} color={tint} />}
      <Text numberOfLines={1} style={{ color: tint, flexShrink: 1, fontSize: 12 }}>{label}</Text>
    </Pressable>
  );
}
