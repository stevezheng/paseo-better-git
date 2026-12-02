import { type PluginWorkspacePanelProps, useRpc, useTabState, useWorkspace } from "@getpaseo/plugin/client";
import { FlatList, Modal, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { z } from "zod";
import { branchAction, type BranchAction } from "../shared/branch-actions.ts";
import { type GitRef, type Scope, oidSchema, scopeSchema } from "../shared/git.ts";
import { BranchPicker, CreateBranchDialog } from "./branch-dialogs.tsx";
import { ChangeDetails } from "./change-details.tsx";
import { GitButton } from "./controls.tsx";
import { GitActionsPanel, gitActionsKey } from "./git-actions-panel.tsx";
import { GitAutoRefresh } from "./git-auto-refresh.tsx";
import { CommitRow, getGraphWidth } from "./graph-row.tsx";
import { filterCommits } from "./keyword.ts";
import { layoutGraph } from "./lanes.ts";
import { useHistory, useHistoryBodyMatches } from "./use-history.ts";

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
  const workspace = useWorkspace(workspaceId, ({ projectKind, kind }) => ({ projectKind, kind }));
  const isGit = workspace?.projectKind === "git";
  const [state, setState] = useTabState(tab, tabSchema, initialTab);
  const [showBranches, setShowBranches] = useState(false);
  const [branchDraft, setBranchDraft] = useState<{ oid: string; name: string } | null>(null);
  const [comparison, setComparison] = useState<{ base: string; target: string } | null>(null);
  const [mode, setMode] = useState<"keyword" | "path" | null>(null);
  const [searchText, setSearchText] = useState("");
  const [path, setPath] = useState<string>();
  const [width, setWidth] = useState(0);
  const [visible, setVisible] = useState<boolean | null>(null);
  const run = useRpc(branchAction);
  const queryClient = useQueryClient();
  const { scope, preview, selected, base } = state;
  const history = useHistory(host.id, workspaceId, isGit, scope, preview, path);
  const { graph, snapshot, commits, boundary, offset } = history;
  const mutation = useMutation({
    mutationFn: (action: BranchAction) => run({ workspaceId, action }),
    onSuccess: (_, action) => {
      if (action.kind === "create") setBranchDraft(null);
      if (action.kind === "switch") {
        setShowBranches(false);
        if (preview) setState({ ...state, preview: null });
        void queryClient.invalidateQueries({ queryKey: gitActionsKey(host.id, workspaceId) });
      }
      return queryClient.invalidateQueries({ queryKey: history.snapshotKey });
    },
  });
  const actionKind = mutation.variables?.kind;
  const actionStatus = mutation.data?.warning ?? (mutation.isSuccess
    ? actionKind === "fetch" ? "Fetch 完成" : actionKind === "switch" ? "已切换分支" : "已创建分支"
    : mutation.isError ? `${actionKind === "fetch" ? "Fetch 失败 · " : ""}${mutation.error.message}` : null);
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
  const bodySearch = useHistoryBodyMatches(host.id, workspaceId, commits, keyword);
  const rows = useMemo(() => {
    if (!keyword) {
      return path ? layoutGraph(commits.map((commit) => ({ ...commit, parents: [] }))) : layoutGraph(commits, boundary);
    }
    const matches = new Set(bodySearch.matches);
    for (const { oid } of filterCommits(commits, refsByOid, keyword)) matches.add(oid);
    return layoutGraph(commits.filter(({ oid }) => matches.has(oid)).map((commit) => ({ ...commit, parents: [] })));
  }, [commits, refsByOid, keyword, path, boundary, bodySearch.matches]);
  const graphWidth = getGraphWidth(rows.reduce((columns, row) => Math.max(columns, row.width), 1));
  const branch = snapshot?.branch ?? (snapshot?.head ? `HEAD ${snapshot.head.slice(0, 8)}` : "当前分支");
  const previewRef = snapshot?.refs.find((ref) => ref.name === preview);
  const refresh = async () => {
    await Promise.all([
      history.refresh(),
      queryClient.invalidateQueries({ queryKey: ["better-git", "working-changes", workspaceId] }),
      queryClient.invalidateQueries({ queryKey: ["better-git", "patch", workspaceId, { kind: "working" }] }),
      queryClient.invalidateQueries({ queryKey: gitActionsKey(host.id, workspaceId) }),
    ]);
  };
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
      key={history.listKey}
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
                <GitButton colors={colors} label="新建分支" disabled={mutation.isPending} onPress={() => {
                  mutation.reset();
                  setBranchDraft({ oid: selected, name: "" });
                }} />
              </View>
              <ChangeDetails key={selected} workspaceId={workspaceId} colors={colors}
                revisions={{ base: null, target: selected }} onFileHistory={openFileHistory} />
            </View>
          )}
        </CommitRow>
      )}
      onEndReached={() => {
        if (!keyword && graph.hasNextPage && !graph.isFetching && !graph.isFetchNextPageError) {
          history.loadOlder();
        }
      }}
      onEndReachedThreshold={0.25}
      ListEmptyComponent={graph.isPending && !history.error ? <ActivityIndicator color={colors.accent} /> : (
        <Text style={{ ...labelStyle, padding: 12 }}>
          {history.error ? "无法读取提交" : bodySearch.pending ? "正在查找提交…" : bodySearch.error ? "无法搜索提交正文" : keyword || path ? "没有匹配的提交" : "此范围没有提交"}
        </Text>
      )}
      ListFooterComponent={graph.isFetchingNextPage ? <ActivityIndicator color={colors.accent} /> : history.hasOlder ? (
        <GitButton colors={colors} label={graph.isFetchNextPageError ? "重试加载" : graph.hasNextPage ? "加载更早提交" : "查看更早提交"}
          disabled={graph.isFetching} onPress={history.loadOlder} />
      ) : null}
    />
  );

  return (
    <View
      style={{ flex: 1, backgroundColor: colors.surface0 }}
      onLayout={({ nativeEvent: { layout } }) => {
        const shown = layout.width > 0 && layout.height > 0;
        if (isGit && shown && visible === false) void refresh();
        setVisible(shown);
        if (shown) setWidth(layout.width);
      }}
    >
      {isGit && visible && <GitAutoRefresh key={`${host.id}:${workspaceId}`} workspaceId={workspaceId} refresh={refresh} />}
      {isGit && <GitActionsPanel key={`${host.id}:${workspaceId}`} hostId={host.id} workspaceId={workspaceId}
        colors={colors} onChange={refresh} />}
      <View style={{ padding: 10, gap: 8, borderBottomWidth: 1, borderColor: colors.border }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          <GitButton colors={colors} label={branch} icon="GitBranch"
            disabled={!snapshot} onPress={() => setShowBranches(true)} />
          <GitButton colors={colors} label="刷新" icon="RefreshCw" disabled={!isGit || history.isFetching}
            onPress={refresh} />
          <GitButton colors={colors} label={mode ? "关闭搜索" : "搜索"} icon="Search"
            disabled={!isGit} onPress={() => setSearchMode(mode ? null : "keyword")} />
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
        {offset > 0 && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <GitButton colors={colors} label="查看较新提交" onPress={history.moveNewer} />
            {commits.length > 0 && <Text style={labelStyle}>第 {offset + 1}–{offset + commits.length} 条提交</Text>}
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
              ? <Text style={labelStyle}>
                在 {commits.length} 条已加载提交中搜索{bodySearch.pending ? " · 正在搜索正文…" : keyword ? ` · ${rows.length} 条匹配` : ""}
              </Text>
              : path && <Text style={labelStyle}>文件历史 · {previewRef?.label ?? scopes[scope]} · {path}</Text>}
            {bodySearch.error && <GitButton colors={colors} label="正文搜索失败，点击重试" onPress={bodySearch.retry} />}
          </View>
        )}
        {history.error && <Text accessibilityRole="alert" style={{ ...labelStyle, color: colors.statusDanger }}>{history.error.message}</Text>}
        {actionStatus && !showBranches && !branchDraft && (
          <Text accessibilityRole={mutation.isError ? "alert" : undefined} style={{
            ...labelStyle, color: mutation.isError ? colors.statusDanger : mutation.data?.warning ? colors.statusWarning : colors.statusSuccess,
          }}>{actionStatus}</Text>
        )}
      </View>
      {isGit ? (
        <ScrollView horizontal contentContainerStyle={{ width: Math.max(width, graphWidth + 160) }}>
          {list}
        </ScrollView>
      ) : <Text style={{ ...labelStyle, padding: 12 }}>此工作区没有可用的 Git 仓库。</Text>}
      <BranchPicker open={showBranches} close={() => setShowBranches(false)}
        colors={colors} busy={mutation.isPending} snapshot={snapshot} isolated={workspace?.kind === "worktree"}
        error={actionKind === "switch" && mutation.isError ? mutation.error.message : undefined} preview={preview}
        onPreview={(ref) => {
          setState({ ...state, preview: ref.name });
          setShowBranches(false);
        }}
        onSwitch={(ref) => mutation.mutate({ kind: "switch", ref: ref.name })}
      />
      <CreateBranchDialog colors={colors} busy={mutation.isPending} draft={branchDraft}
        error={actionKind === "create" && mutation.isError ? mutation.error.message : undefined}
        onRename={(name) => setBranchDraft((current) => current && { ...current, name })}
        onSubmit={(name, from) => mutation.mutate({ kind: "create", name, from })}
        close={() => !mutation.isPending && setBranchDraft(null)}
      />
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
