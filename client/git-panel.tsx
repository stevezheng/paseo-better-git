import { type PluginWorkspacePanelProps, useRpc, useTabState, useWorkspace } from "@getpaseo/plugin/client";
import { FlatList, Modal, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { z } from "zod";
import { type GitRef, type HistoryCursor, type Scope, oidSchema, scopeSchema, workspaceGraph } from "../shared/git.ts";
import { ChangeDetails } from "./change-details.tsx";
import { GitButton } from "./controls.tsx";
import { CommitRow, getGraphWidth } from "./graph-row.tsx";
import { filterCommits } from "./keyword.ts";
import { layoutGraph } from "./lanes.ts";

const tabSchema = z.object({
  scope: scopeSchema,
  preview: z.string().nullable(),
  selected: oidSchema.nullable(),
  base: oidSchema.nullable().default(null),
});
const initialTab = { scope: "local", preview: null, selected: null, base: null } as const;
const scopes: Record<Scope, string> = { branch: "当前分支", local: "本地分支", all: "全部引用" };

export function GitPanel({ workspaceId, host, tab, theme }: PluginWorkspacePanelProps) {
  const { colors } = theme;
  const kind = useWorkspace(workspaceId, ({ projectKind }) => projectKind);
  const [state, setState] = useTabState(tab, tabSchema, initialTab);
  const [showBranches, setShowBranches] = useState(false);
  const [comparison, setComparison] = useState<{ base: string; target: string } | null>(null);
  const [mode, setMode] = useState<"keyword" | "path" | null>(null);
  const [searchText, setSearchText] = useState("");
  const [path, setPath] = useState<string>();
  const [width, setWidth] = useState(0);
  const visible = useRef<boolean | null>(null);
  const read = useRpc(workspaceGraph);
  const { scope, preview, selected, base } = state;
  const graph = useInfiniteQuery({
    queryKey: ["better-git", host.id, workspaceId, scope, preview, path ?? null],
    enabled: kind === "git",
    initialPageParam: null as HistoryCursor | null,
    queryFn: ({ pageParam }) => read({ workspaceId, scope, preview, cursor: pageParam, ...(path && { path }) }),
    getNextPageParam: (page) => page.next,
    refetchOnMount: "always",
    retry: false,
  });
  const snapshot = graph.data?.pages[0]?.snapshot;
  const commits = useMemo(() => graph.data?.pages.flatMap((page) => page.commits) ?? [], [graph.data]);
  const refsByOid = useMemo(() => {
    const result = new Map<string, GitRef[]>();
    for (const ref of snapshot?.refs ?? []) {
      const refs = result.get(ref.oid) ?? [];
      refs.push(ref);
      result.set(ref.oid, refs);
    }
    return result;
  }, [snapshot]);
  const keyword = mode === "keyword" ? searchText.trim() : "";
  const rows = useMemo(() => {
    const results = filterCommits(commits, refsByOid, keyword);
    return layoutGraph(keyword || path ? results.map((commit) => ({ ...commit, parents: [] })) : results);
  }, [commits, refsByOid, keyword, path]);
  const graphWidth = getGraphWidth(rows.reduce((columns, row) => Math.max(columns, row.width), 1));
  const branch = snapshot?.branch ?? (snapshot?.head ? `HEAD ${snapshot.head.slice(0, 8)}` : "当前分支");
  const previewRef = snapshot?.refs.find((ref) => ref.name === preview);
  const refresh = () => void graph.refetch();
  const labelStyle = { color: colors.foregroundMuted, fontSize: 12 };
  const setSearchMode = (next: typeof mode) => {
    setMode(next);
    setSearchText("");
    setPath(undefined);
  };
  const openFileHistory = (file: string) => {
    setMode("path");
    setSearchText(file);
    setPath(file);
    setComparison(null);
  };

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
        >
          {item.commit.oid === selected && (
            <View style={{ paddingRight: 10, paddingBottom: 12, gap: 8 }}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                <GitButton colors={colors} label="设为基准" selected={base === selected}
                  onPress={() => setState({ ...state, base: selected })} />
                {base && base !== selected && <GitButton colors={colors} label="与基准对比"
                  onPress={() => setComparison({ base, target: selected })} />}
              </View>
              <ChangeDetails key={selected} workspaceId={workspaceId} colors={colors}
                revisions={{ base: null, target: selected }} onFileHistory={openFileHistory} />
            </View>
          )}
        </CommitRow>
      )}
      onEndReached={() => {
        if (!keyword && graph.hasNextPage && !graph.isFetching && !graph.isFetchNextPageError) {
          void graph.fetchNextPage();
        }
      }}
      onEndReachedThreshold={0.25}
      ListEmptyComponent={graph.isPending ? <ActivityIndicator color={colors.accent} /> : (
        <Text style={{ ...labelStyle, padding: 12 }}>
          {graph.isError ? "无法读取提交" : keyword || path ? "没有匹配的提交" : "此范围没有提交"}
        </Text>
      )}
      ListFooterComponent={graph.isFetchingNextPage ? <ActivityIndicator color={colors.accent} /> : !keyword && graph.hasNextPage ? (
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
          <GitButton colors={colors} label={mode ? "关闭搜索" : "搜索"} icon="Search"
            disabled={kind !== "git"} onPress={() => setSearchMode(mode ? null : "keyword")} />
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
              : "工作区干净"} · 已加载 {commits.length} 条提交
          </Text>
        )}
        {base && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text style={labelStyle}>基准 {base.slice(0, 8)}</Text>
            <GitButton colors={colors} label="清除基准" onPress={() => setState({ ...state, base: null })} />
          </View>
        )}
        {mode && (
          <View style={{ gap: 6 }}>
            <View style={{ flexDirection: "row", gap: 6 }}>
              <GitButton colors={colors} label="关键词" selected={mode === "keyword"}
                onPress={() => mode !== "keyword" && setSearchMode("keyword")} />
              <GitButton colors={colors} label="文件路径" selected={mode === "path"}
                onPress={() => mode !== "path" && setSearchMode("path")} />
            </View>
            <View style={{ flexDirection: "row", gap: 6 }}>
              <TextInput value={searchText} onChangeText={setSearchText}
                accessibilityLabel={mode === "keyword" ? "搜索已加载提交" : "搜索文件路径"}
                placeholder={mode === "keyword" ? "提交说明、作者、哈希或分支名" : "仓库相对路径"}
                placeholderTextColor={colors.foregroundMuted}
                autoCorrect={false} autoCapitalize="none" onSubmitEditing={() => mode === "path" && searchText && openFileHistory(searchText)}
                style={{ flex: 1, minWidth: 0, color: colors.foreground, borderColor: colors.border,
                  borderWidth: 1, borderRadius: 5, padding: 6, fontSize: 13 }} />
              {mode === "path" && <GitButton colors={colors} label="查找" disabled={!searchText}
                onPress={() => openFileHistory(searchText)} />}
            </View>
            {mode === "keyword"
              ? <Text style={labelStyle}>在 {commits.length} 条已加载提交中搜索{keyword ? ` · ${rows.length} 条匹配` : ""}</Text>
              : path && <Text style={labelStyle}>文件历史 · {previewRef?.label ?? scopes[scope]} · {path}</Text>}
          </View>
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
      <Modal open={comparison !== null} title="对比提交" onOpenChange={(open) => !open && setComparison(null)}>
        <Modal.Content>
          {comparison && (
            <View style={{ gap: 12 }}>
              <Text selectable style={{ color: colors.foreground }}>
                基准 {comparison.base.slice(0, 12)} → 目标 {comparison.target.slice(0, 12)}
              </Text>
              <GitButton colors={colors} label="交换方向" icon="ArrowLeftRight"
                onPress={() => setComparison({ base: comparison.target, target: comparison.base })} />
              <ChangeDetails key={`${comparison.base}/${comparison.target}`} workspaceId={workspaceId}
                revisions={comparison} colors={colors} onFileHistory={openFileHistory} />
            </View>
          )}
        </Modal.Content>
      </Modal>
    </View>
  );
}
