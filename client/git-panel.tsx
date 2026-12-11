import { type PluginWorkspacePanelProps, useRpc, useTabState, useWorkspace } from "@getpaseo/plugin/client";
import { copyText, FlatList, Icon, Modal, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View, type FlatList as NativeFlatList, type TextInput as NativeTextInput } from "react-native";
import { z } from "zod";
import { branchAction, checkoutBlockedByChanges, checkoutBlockedByWorktree, type BranchAction } from "../shared/branch-actions.ts";
import { type Commit, type GitRef, type Scope, oidSchema, scopeSchema } from "../shared/git.ts";
import { formatRpcErrorMessage, isMissingWorkspaceDirectoryError } from "./action-error.ts";
import { BranchPicker, CreateBranchDialog } from "./branch-dialogs.tsx";
import { ChangeDetails, WorkingChangesDetails } from "./change-details.tsx";
import { GitButton } from "./controls.tsx";
import { GitActionsPanel, gitActionsKey } from "./git-actions-panel.tsx";
import { GitAutoRefresh } from "./git-auto-refresh.tsx";
import { withAlpha } from "./graph-helpers.ts";
import { type ColumnLayout, CommitRow, getMinGraphWidth, TableHeader, UncommittedRow } from "./graph-row.tsx";
import { filterCommits } from "./keyword.ts";
import { type GraphRow, layoutGraph } from "./lanes.ts";
import { useHistory, useHistoryBodyMatches } from "./use-history.ts";
import { type ContextMenuItem, isWeb, useWebKeyboardShortcuts, WebFloatingMenu } from "./web.ts";

const UNCOMMITTED_ID = "__UNCOMMITTED__";

const tabSchema = z.object({
  scope: scopeSchema,
  preview: z.string().nullable(),
  selected: z.union([oidSchema, z.literal(UNCOMMITTED_ID)]).nullable(),
  base: oidSchema.nullable().default(null),
  detailsPosition: z.enum(["inline", "docked"]).default("inline"),
});
const initialTab = {
  scope: "local",
  preview: null,
  selected: null,
  base: null,
  detailsPosition: "inline",
} as const;

const scopes: Record<Scope, string> = { branch: "当前", local: "本地", all: "全部" };
const scopeFullLabels: Record<Scope, string> = { branch: "当前分支", local: "本地分支", all: "全部引用" };

type ListEntry =
  | { kind: "uncommitted"; id: typeof UNCOMMITTED_ID; changed: number; untracked: number; headColumn: number }
  | { kind: "commit"; id: string; row: GraphRow };

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

export function GitPanel({ workspaceId, host, tab, theme, layout: hostLayout }: PluginWorkspacePanelProps) {
  const { colors } = theme;
  const toast = useToast();
  const workspace = useWorkspace(workspaceId, ({ projectKind, kind }) => ({ projectKind, kind }));
  const isGit = workspace?.projectKind === "git";
  const [state, setState] = useTabState(tab, tabSchema, initialTab);
  const [showBranches, setShowBranches] = useState(false);
  const [branchDraft, setBranchDraft] = useState<{ oid: string; name: string } | null>(null);
  const [comparison, setComparison] = useState<{ base: string; target: string } | null>(null);
  const [mode, setMode] = useState<"keyword" | "path" | null>(null);
  const [searchText, setSearchText] = useState("");
  const [filterOnlyMatches, setFilterOnlyMatches] = useState(false);
  const [matchCursor, setMatchCursor] = useState(0);
  const [path, setPath] = useState<string>();
  const [width, setWidth] = useState(0);
  const [graphExtra, setGraphExtra] = useState(0);
  const [dateWidth, setDateWidth] = useState(108);
  const [authorWidth, setAuthorWidth] = useState(118);
  const [commitWidth, setCommitWidth] = useState(76);
  const [contextTarget, setContextTarget] = useState<{
    commit: Commit;
    position: { x: number; y: number } | null;
  } | null>(null);

  const [visible, setVisible] = useState<boolean | null>(null);
  const listRef = useRef<NativeFlatList<ListEntry>>(null);
  const searchInputRef = useRef<NativeTextInput>(null);
  const run = useRpc(branchAction);
  const queryClient = useQueryClient();
  const { scope, preview, selected, base, detailsPosition } = state;
  const history = useHistory(host.id, workspaceId, isGit, scope, preview, path);
  const { graph, snapshot, commits, boundary, offset } = history;

  const mutation = useMutation({
    mutationFn: (action: BranchAction) => run({ workspaceId, action }),
    onSuccess: (data, action) => {
      if (action.kind === "create") {
        setBranchDraft(null);
        toast.show(`已创建分支 ${action.name}`, { variant: "success" });
      } else if (action.kind === "switch") {
        setShowBranches(false);
        if (preview) setState({ ...state, preview: null });
        toast.show(data.warning ?? "已切换分支", { variant: data.warning ? "warning" : "success" });
        void queryClient.invalidateQueries({ queryKey: gitActionsKey(host.id, workspaceId) });
      } else if (action.kind === "fetch") {
        toast.show(data.warning ?? "Fetch 完成", { variant: data.warning ? "warning" : "success" });
      }
      return queryClient.invalidateQueries({ queryKey: history.snapshotKey });
    },
    onError: (error, action) => {
      const prefix = action.kind === "fetch" ? "Fetch 失败：" : action.kind === "switch" ? "切换失败：" : "创建失败：";
      toast.error(`${prefix}${formatRpcErrorMessage(error)}`);
    },
  });

  const actionKind = mutation.variables?.kind;
  const commitsByOid = useMemo(() => new Map(commits.map((commit) => [commit.oid, commit])), [commits]);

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

  const matchedOids = useMemo(() => {
    if (!keyword) return new Set<string>();
    return new Set([
      ...filterCommits(commits, refsByOid, keyword).map((commit) => commit.oid),
      ...(bodySearch.matches ?? []),
    ]);
  }, [commits, refsByOid, keyword, bodySearch.matches]);

  const rows = useMemo(() => {
    const displayed = keyword && filterOnlyMatches
      ? commits.filter((commit) => matchedOids.has(commit.oid))
      : commits;
    const flattenTopology = Boolean((keyword && filterOnlyMatches) || path);
    return flattenTopology
      ? layoutGraph(displayed.map((commit) => ({ ...commit, parents: [] })))
      : layoutGraph(displayed, boundary);
  }, [commits, matchedOids, keyword, filterOnlyMatches, path, boundary]);

  const hasUncommitted = Boolean(snapshot && (snapshot.changed > 0 || snapshot.untracked > 0) && !path && !preview && offset === 0);
  const headRow = useMemo(() => rows.find((row) => row.commit.oid === snapshot?.head), [rows, snapshot?.head]);
  const headColumn = headRow?.dot.column ?? 0;

  const entries = useMemo<ListEntry[]>(() => {
    const items: ListEntry[] = [];
    if (hasUncommitted && snapshot) {
      items.push({
        kind: "uncommitted",
        id: UNCOMMITTED_ID,
        changed: snapshot.changed,
        untracked: snapshot.untracked,
        headColumn,
      });
    }
    for (const row of rows) {
      items.push({ kind: "commit", id: row.commit.oid, row });
    }
    return items;
  }, [hasUncommitted, snapshot, headColumn, rows]);

  const matchedEntryIndices = useMemo(() => {
    if (!keyword) return [];
    const indices: number[] = [];
    entries.forEach((entry, index) => {
      if (entry.kind === "commit" && matchedOids.has(entry.id)) indices.push(index);
    });
    return indices;
  }, [entries, keyword, matchedOids]);

  const activeMatchIndex = matchedEntryIndices.length > 0
    ? matchedEntryIndices[matchCursor % matchedEntryIndices.length]
    : -1;
  const activeMatchId = activeMatchIndex >= 0 ? entries[activeMatchIndex]?.id ?? null : null;

  const maxColumns = useMemo(() => rows.reduce((cols, row) => Math.max(cols, row.width), 1), [rows]);
  const minGraphW = getMinGraphWidth(maxColumns);
  const effectiveTier: ColumnLayout["tier"] =
    hostLayout.compact || (width > 0 && width < 520)
      ? "narrow"
      : width > 0 && width < 760
        ? "medium"
        : "wide";

  const columnLayout: ColumnLayout = useMemo(
    () => ({
      tier: effectiveTier,
      graphWidth: clamp(minGraphW + graphExtra, minGraphW, 240),
      dateWidth,
      authorWidth,
      commitWidth,
    }),
    [effectiveTier, minGraphW, graphExtra, dateWidth, authorWidth, commitWidth],
  );

  const handleColumnResize = useCallback((column: "graph" | "date" | "author" | "commit", delta: number) => {
    if (column === "graph") {
      setGraphExtra((prev) => clamp(prev + delta, 0, 140));
    } else if (column === "date") {
      setDateWidth((prev) => clamp(prev - delta, 72, 200));
    } else if (column === "author") {
      setDateWidth((prev) => clamp(prev + delta, 72, 200));
      setAuthorWidth((prev) => clamp(prev - delta, 72, 240));
    } else if (column === "commit") {
      setAuthorWidth((prev) => clamp(prev + delta, 72, 240));
      setCommitWidth((prev) => clamp(prev - delta, 62, 130));
    }
  }, []);

  const branch = snapshot?.branch ?? (snapshot?.head ? `HEAD ${snapshot.head.slice(0, 7)}` : "当前分支");
  const missingDirectoryMessage = isMissingWorkspaceDirectoryError(history.error)
    ? formatRpcErrorMessage(history.error)
    : null;
  const previewRef = snapshot?.refs.find((ref) => ref.name === preview);
  const checkoutBlocked = workspace?.kind === "worktree" || snapshot?.mainCheckout === false
    ? checkoutBlockedByWorktree
    : snapshot && (snapshot.changed || snapshot.untracked)
      ? checkoutBlockedByChanges
      : null;

  const refresh = useCallback(async () => {
    await Promise.all([
      history.refresh(),
      queryClient.invalidateQueries({ queryKey: ["better-git", "working-changes", workspaceId] }),
      queryClient.invalidateQueries({ queryKey: ["better-git", "patch", workspaceId, { kind: "working" }] }),
      queryClient.invalidateQueries({ queryKey: gitActionsKey(host.id, workspaceId) }),
    ]);
  }, [history, host.id, queryClient, workspaceId]);

  const copyValue = useCallback((text: string, label: string) => {
    void copyText(text)
      .then(() => toast.show(`已复制 ${label}`, { variant: "success", durationMs: 1800 }))
      .catch(() => toast.error("复制失败"));
  }, [toast]);

  const scrollToEntryIndex = useCallback((index: number) => {
    if (index < 0 || index >= entries.length) return;
    try {
      listRef.current?.scrollToIndex({ index, viewPosition: 0.3, animated: true });
    } catch {
      // FlatList may not have measured far items yet; safe no-op.
    }
  }, [entries.length]);

  const jumpToCommit = useCallback((oid: string) => {
    const idx = entries.findIndex((entry) => entry.kind === "commit" && entry.id === oid);
    if (idx < 0) {
      toast.show(`提交 ${oid.slice(0, 7)} 不在当前已加载列表中`, { variant: "info" });
      return;
    }
    setState({ ...state, selected: oid });
    scrollToEntryIndex(idx);
  }, [entries, scrollToEntryIndex, setState, state, toast]);

  const jumpSearchMatch = useCallback((step: -1 | 1) => {
    if (matchedEntryIndices.length === 0) return;
    const nextCursor = (matchCursor + step + matchedEntryIndices.length) % matchedEntryIndices.length;
    setMatchCursor(nextCursor);
    const targetEntryIdx = matchedEntryIndices[nextCursor];
    scrollToEntryIndex(targetEntryIdx);
  }, [matchCursor, matchedEntryIndices, scrollToEntryIndex]);

  const setSearchMode = useCallback((next: typeof mode) => {
    setMode(next);
    setSearchText("");
    setMatchCursor(0);
    setPath(undefined);
    if (next) {
      setTimeout(() => searchInputRef.current?.focus(), 30);
    }
  }, []);

  const openFileHistory = useCallback((file: string) => {
    setMode("path");
    setSearchText(file);
    setPath(file);
    setComparison(null);
  }, []);

  const handleModifierCompare = useCallback((oid: string) => {
    const anchor = base ?? (selected && selected !== UNCOMMITTED_ID ? selected : null);
    if (!anchor || anchor === oid) {
      setState({ ...state, base: oid });
      toast.show(`已设 ${oid.slice(0, 7)} 为基准，⌘+点击另一提交即可对比`, { variant: "info", durationMs: 2400 });
      return;
    }
    setComparison({ base: anchor, target: oid });
  }, [base, selected, setState, state, toast]);

  const handleRefPress = useCallback((ref: GitRef) => {
    if (ref.kind === "tag") {
      jumpToCommit(ref.oid);
      return;
    }
    setState({ ...state, preview: preview === ref.name ? null : ref.name });
  }, [jumpToCommit, preview, setState, state]);

  // Keyboard shortcuts for desktop/web
  const moveSelection = useCallback((delta: -1 | 1) => {
    if (entries.length === 0) return;
    const currentIndex = selected ? entries.findIndex((entry) => entry.id === selected) : -1;
    const nextIndex = currentIndex < 0
      ? (delta > 0 ? 0 : entries.length - 1)
      : clamp(currentIndex + delta, 0, entries.length - 1);
    const nextEntry = entries[nextIndex];
    if (!nextEntry) return;
    setState({ ...state, selected: nextEntry.id });
    scrollToEntryIndex(nextIndex);
  }, [entries, scrollToEntryIndex, selected, setState, state]);

  const handleEscape = useCallback(() => {
    if (contextTarget) setContextTarget(null);
    else if (comparison) setComparison(null);
    else if (mode) setSearchMode(null);
    else if (selected) setState({ ...state, selected: null });
  }, [comparison, contextTarget, mode, selected, setSearchMode, setState, state]);

  useWebKeyboardShortcuts({
    enabled: isGit && !showBranches && !branchDraft,
    onMove: moveSelection,
    onEnter: () => {
      if (!selected && entries[0]) setState({ ...state, selected: entries[0].id });
    },
    onEscape: handleEscape,
    onFind: () => {
      if (!mode) setSearchMode("keyword");
      else searchInputRef.current?.focus();
    },
  });

  // Build context menu items for the right-clicked / long-pressed commit
  const contextMenuItems = useMemo<ContextMenuItem[]>(() => {
    if (!contextTarget) return [];
    const target = contextTarget.commit;
    const refs = refsByOid.get(target.oid) ?? [];
    const localBranches = refs.filter((ref) => ref.kind === "branch");
    const items: ContextMenuItem[] = [
      {
        id: "toggle-details",
        label: selected === target.oid ? "收起提交详情" : "查看提交详情",
        icon: "FileDiff",
        onSelect: () => setState({ ...state, selected: selected === target.oid ? null : target.oid }),
      },
      {
        id: "set-base",
        label: base === target.oid ? "清除对比基准" : "设为对比基准",
        icon: "Pin",
        onSelect: () => setState({ ...state, base: base === target.oid ? null : target.oid }),
      },
    ];
    if (base && base !== target.oid) {
      items.push({
        id: "compare-base",
        label: `与基准 ${base.slice(0, 7)} 对比`,
        icon: "GitCompareArrows",
        shortcut: isWeb ? "⌘+点击" : undefined,
        onSelect: () => setComparison({ base, target: target.oid }),
      });
    }
    items.push(
      { id: "sep-1", separator: true },
      {
        id: "create-branch",
        label: "从此提交新建分支…",
        icon: "GitBranchPlus",
        disabled: mutation.isPending,
        onSelect: () => {
          mutation.reset();
          setBranchDraft({ oid: target.oid, name: "" });
        },
      },
    );
    for (const ref of localBranches) {
      const isCurrent = ref.label === snapshot?.branch;
      items.push({
        id: `preview-${ref.name}`,
        label: preview === ref.name ? `退出预览 ${ref.label}` : `仅预览分支 ${ref.label}`,
        icon: "Eye",
        onSelect: () => setState({ ...state, preview: preview === ref.name ? null : ref.name }),
      });
      if (!isCurrent) {
        items.push({
          id: `switch-${ref.name}`,
          label: `切换到分支 ${ref.label}`,
          icon: "GitBranch",
          disabled: mutation.isPending || Boolean(checkoutBlocked || ref.checkedOutAt),
          onSelect: () => mutation.mutate({ kind: "switch", ref: ref.name }),
        });
      }
    }
    items.push(
      { id: "sep-2", separator: true },
      {
        id: "copy-short",
        label: `复制短哈希 (${target.oid.slice(0, 7)})`,
        icon: "Copy",
        onSelect: () => copyValue(target.oid.slice(0, 7), target.oid.slice(0, 7)),
      },
      {
        id: "copy-full",
        label: "复制完整哈希",
        icon: "Hash",
        onSelect: () => copyValue(target.oid, target.oid.slice(0, 10)),
      },
      {
        id: "copy-subject",
        label: "复制提交说明",
        icon: "FileText",
        onSelect: () => copyValue(target.subject, "提交说明"),
      },
    );
    return items;
  }, [base, checkoutBlocked, contextTarget, copyValue, mutation, preview, refsByOid, selected, setState, snapshot?.branch, state]);

  const wideDetails = effectiveTier === "wide" || (width >= 660 && !hostLayout.compact);
  const selectedCommit = selected && selected !== UNCOMMITTED_ID ? commitsByOid.get(selected) : undefined;

  const renderDetailsBody = (targetId: string) => {
    if (targetId === UNCOMMITTED_ID) {
      return (
        <WorkingChangesDetails
          workspaceId={workspaceId}
          colors={colors}
          wide={wideDetails}
          onFileHistory={openFileHistory}
          onClose={() => setState({ ...state, selected: null })}
        />
      );
    }
    return (
      <ChangeDetails
        key={targetId}
        workspaceId={workspaceId}
        revisions={{ base: null, target: targetId }}
        commit={commitsByOid.get(targetId)}
        colors={colors}
        wide={wideDetails}
        baseOid={base}
        busy={mutation.isPending}
        onSetBase={() => setState({ ...state, base: base === targetId ? null : targetId })}
        onCompareWithBase={base && base !== targetId ? () => setComparison({ base, target: targetId }) : undefined}
        onCreateBranch={() => {
          mutation.reset();
          setBranchDraft({ oid: targetId, name: "" });
        }}
        onSelectCommit={jumpToCommit}
        onFileHistory={openFileHistory}
        onClose={() => setState({ ...state, selected: null })}
      />
    );
  };

  const toggleDetailsPosition = () => {
    setState({ ...state, detailsPosition: detailsPosition === "inline" ? "docked" : "inline" });
  };

  const list = (
    <FlatList
      key={history.listKey}
      ref={listRef}
      style={{ flex: 1 }}
      data={entries}
      keyExtractor={(entry) => entry.id}
      extraData={{ selected, base, activeMatchId, detailsPosition, columnLayout, keyword }}
      renderItem={({ item }) => {
        if (item.kind === "uncommitted") {
          const isSelected = selected === UNCOMMITTED_ID;
          return (
            <UncommittedRow
              changed={item.changed}
              untracked={item.untracked}
              headColumn={item.headColumn}
              layout={columnLayout}
              colors={colors}
              selected={isSelected}
              onPress={() => setState({ ...state, selected: isSelected ? null : UNCOMMITTED_ID })}
            >
              {isSelected && detailsPosition === "inline" ? renderDetailsBody(UNCOMMITTED_ID) : undefined}
            </UncommittedRow>
          );
        }
        const { row } = item;
        const oid = row.commit.oid;
        const isSelected = selected === oid;
        const isHead = oid === snapshot?.head;
        return (
          <CommitRow
            row={row}
            selected={isSelected}
            isBase={base === oid}
            isSearchHit={Boolean(keyword && matchedOids.has(oid))}
            isActiveSearchHit={activeMatchId === oid}
            refs={refsByOid.get(oid) ?? []}
            head={isHead}
            currentBranch={snapshot?.branch}
            uncommittedAbove={hasUncommitted && isHead}
            layout={columnLayout}
            colors={colors}
            onPress={() => setState({ ...state, selected: isSelected ? null : oid })}
            onModifierClick={() => handleModifierCompare(oid)}
            onContextMenu={(position) => setContextTarget({ commit: row.commit, position })}
            onLongPress={() => setContextTarget({ commit: row.commit, position: null })}
            onCopyHash={(hash) => copyValue(hash.slice(0, 7), hash.slice(0, 7))}
            onRefPress={handleRefPress}
          >
            {isSelected && detailsPosition === "inline" ? renderDetailsBody(oid) : undefined}
          </CommitRow>
        );
      }}
      onEndReached={() => {
        if (!keyword && graph.hasNextPage && !graph.isFetching && !graph.isFetchNextPageError) {
          history.loadOlder();
        }
      }}
      onEndReachedThreshold={0.25}
      ListEmptyComponent={
        graph.isPending && !history.error ? (
          <View style={{ padding: 20, flexDirection: "row", alignItems: "center", gap: 8 }}>
            <ActivityIndicator size="small" color={colors.accent} />
            <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>正在加载提交历史…</Text>
          </View>
        ) : (
          <Text style={{ color: colors.foregroundMuted, fontSize: 12, padding: 14 }}>
            {history.error ? "无法读取提交" : bodySearch.pending ? "正在查找提交…" : bodySearch.error ? "无法搜索提交正文" : keyword || path ? "没有匹配的提交" : "此范围没有提交"}
          </Text>
        )
      }
      ListFooterComponent={
        graph.isFetchingNextPage ? (
          <View style={{ padding: 12, alignItems: "center" }}>
            <ActivityIndicator size="small" color={colors.accent} />
          </View>
        ) : history.hasOlder ? (
          <View style={{ padding: 10, alignItems: "flex-start" }}>
            <GitButton
              colors={colors}
              compact
              label={graph.isFetchNextPageError ? "重试加载" : graph.hasNextPage ? "加载更早提交" : "查看更早提交"}
              disabled={graph.isFetching}
              onPress={history.loadOlder}
            />
          </View>
        ) : null
      }
    />
  );

  return (
    <View
      style={{ flex: 1, backgroundColor: colors.surface0 }}
      onLayout={({ nativeEvent: { layout } }) => {
        const shown = layout.width > 0 && layout.height > 0;
        if (isGit && !missingDirectoryMessage && shown && visible === false) void refresh();
        setVisible(shown);
        if (shown) setWidth(layout.width);
      }}
    >
      {isGit && visible && !missingDirectoryMessage && (
        <GitAutoRefresh key={`${host.id}:${workspaceId}`} workspaceId={workspaceId} refresh={refresh} />
      )}
      {missingDirectoryMessage ? (
        <View style={{ padding: 14, gap: 10 }}>
          <View
            accessibilityRole="alert"
            style={{
              gap: 8,
              padding: 12,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: withAlpha(colors.statusDanger, 0.4),
              backgroundColor: withAlpha(colors.statusDanger, 0.08),
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Icon name="AlertCircle" size={15} color={colors.statusDanger} />
              <Text style={{ color: colors.statusDanger, fontSize: 13, fontWeight: "600" }}>
                工作区目录不存在
              </Text>
            </View>
            <Text selectable style={{ color: colors.foreground, fontSize: 12, lineHeight: 18 }}>
              {missingDirectoryMessage}
            </Text>
            <Text style={{ color: colors.foregroundMuted, fontSize: 11.5, lineHeight: 17 }}>
              若该工作区任务已完成，可直接归档工作区；如果已重新创建或恢复目录，可点击下方按钮重新检测。
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 2 }}>
              <GitButton
                colors={colors}
                compact
                icon="RefreshCw"
                label={history.isFetching ? "检测中…" : "重新检测"}
                loading={history.isFetching}
                disabled={history.isFetching}
                onPress={refresh}
              />
            </View>
          </View>
        </View>
      ) : (
        <>
          {isGit && <GitActionsPanel key={`${host.id}:${workspaceId}`} hostId={host.id} workspaceId={workspaceId}
            colors={colors} onChange={refresh} />}
      {/* Compact single-row VS Code Git Graph toolbar */}
      <View
        style={{
          paddingHorizontal: 8,
          paddingVertical: 6,
          gap: 6,
          backgroundColor: colors.surface1,
          borderBottomWidth: 1,
          borderColor: colors.border,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6, flexShrink: 1 }}>
            <GitButton
              colors={colors}
              compact
              label={previewRef ? `预览: ${previewRef.label}` : branch}
              icon="GitBranch"
              selected={Boolean(preview)}
              disabled={!snapshot}
              onPress={() => setShowBranches(true)}
            />
            {preview && (
              <GitButton
                colors={colors}
                compact
                icon="X"
                accessibilityLabel="退出分支预览"
                onPress={() => setState({ ...state, preview: null })}
              />
            )}
            <View
              style={{
                flexDirection: "row",
                padding: 2,
                gap: 2,
                borderRadius: 6,
                backgroundColor: colors.surface0,
                borderWidth: 1,
                borderColor: colors.border,
              }}
            >
              {(Object.keys(scopes) as Scope[]).map((value) => {
                const active = !preview && scope === value;
                return (
                  <Pressable
                    key={value}
                    accessibilityRole="button"
                    accessibilityLabel={scopeFullLabels[value]}
                    accessibilityState={{ selected: active }}
                    onPress={() => setState({ ...state, scope: value, preview: null })}
                    style={(pressState) => ({
                      paddingHorizontal: 7,
                      paddingVertical: 3,
                      borderRadius: 4,
                      backgroundColor: active
                        ? colors.accent
                        : "hovered" in pressState && pressState.hovered
                          ? colors.surface2
                          : "transparent",
                    })}
                  >
                    <Text
                      style={{
                        fontSize: 11.5,
                        fontWeight: active ? "600" : "400",
                        color: active ? colors.accentForeground : colors.foregroundMuted,
                      }}
                    >
                      {scopes[value]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {base && (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingLeft: 7,
                  paddingRight: 4,
                  paddingVertical: 3,
                  borderRadius: 5,
                  borderWidth: 1,
                  borderColor: withAlpha(colors.accent, 0.5),
                  backgroundColor: withAlpha(colors.accent, 0.14),
                }}
              >
                <Icon name="Pin" size={11} color={colors.accent} />
                <Text style={{ color: colors.foreground, fontSize: 11, fontFamily: "monospace" }}>
                  基准 {base.slice(0, 7)}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="清除对比基准"
                  onPress={() => setState({ ...state, base: null })}
                  style={{ padding: 2 }}
                >
                  <Icon name="X" size={11} color={colors.foregroundMuted} />
                </Pressable>
              </View>
            )}
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            {effectiveTier === "wide" && snapshot && (
              <Text style={{ color: colors.foregroundMuted, fontSize: 11, marginRight: 4 }}>
                {commits.length}{graph.hasNextPage ? "+" : ""} 条
              </Text>
            )}
            <GitButton
              colors={colors}
              compact
              subtle
              icon={detailsPosition === "docked" ? "ListCollapse" : "PanelBottom"}
              accessibilityLabel={detailsPosition === "docked" ? "切换为行内展开详情" : "切换为底部停靠详情"}
              selected={detailsPosition === "docked"}
              onPress={toggleDetailsPosition}
            />
            <GitButton
              colors={colors}
              compact
              subtle
              icon="Search"
              accessibilityLabel={mode ? "关闭搜索" : "搜索提交或文件历史"}
              selected={mode !== null}
              disabled={!isGit}
              onPress={() => setSearchMode(mode ? null : "keyword")}
            />
            <GitButton
              colors={colors}
              compact
              subtle
              icon="RefreshCw"
              accessibilityLabel="刷新"
              disabled={!isGit || history.isFetching}
              onPress={refresh}
            />
          </View>
        </View>

        {/* Compact inline Find / File History bar */}
        {mode && (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 6,
              paddingTop: 4,
              borderTopWidth: 1,
              borderColor: withAlpha(colors.border, 0.7),
            }}
          >
            <View style={{ flexDirection: "row", gap: 3 }}>
              <GitButton
                colors={colors}
                compact
                label="查找"
                selected={mode === "keyword"}
                onPress={() => mode !== "keyword" && setSearchMode("keyword")}
              />
              <GitButton
                colors={colors}
                compact
                label="文件历史"
                selected={mode === "path"}
                onPress={() => mode !== "path" && setSearchMode("path")}
              />
            </View>
            <View style={{ flex: 1, minWidth: 160, flexDirection: "row", alignItems: "center", gap: 4 }}>
              <TextInput
                ref={searchInputRef}
                value={searchText}
                onChangeText={(value) => {
                  setSearchText(value);
                  setMatchCursor(0);
                }}
                accessibilityLabel={mode === "keyword" ? "搜索已加载提交" : "搜索文件路径"}
                placeholder={mode === "keyword" ? "提交说明、作者、哈希或分支名…" : "输入仓库相对路径后回车…"}
                placeholderTextColor={colors.foregroundMuted}
                autoCorrect={false}
                autoCapitalize="none"
                onSubmitEditing={() => {
                  if (mode === "path" && searchText.trim()) openFileHistory(searchText.trim());
                  else if (mode === "keyword" && matchedEntryIndices.length > 0) jumpSearchMatch(1);
                }}
                style={{
                  flex: 1,
                  minWidth: 0,
                  color: colors.foreground,
                  backgroundColor: colors.surface0,
                  borderColor: colors.border,
                  borderWidth: 1,
                  borderRadius: 5,
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  fontSize: 12,
                }}
              />
              {mode === "keyword" ? (
                <>
                  {keyword ? (
                    <Text style={{ color: colors.foregroundMuted, fontSize: 11, minWidth: 44, textAlign: "center" }}>
                      {matchedEntryIndices.length > 0
                        ? `${(matchCursor % matchedEntryIndices.length) + 1}/${matchedEntryIndices.length}`
                        : "0 条"}
                    </Text>
                  ) : null}
                  <GitButton
                    colors={colors}
                    compact
                    subtle
                    icon="ChevronUp"
                    accessibilityLabel="上一个匹配"
                    disabled={matchedEntryIndices.length === 0}
                    onPress={() => jumpSearchMatch(-1)}
                  />
                  <GitButton
                    colors={colors}
                    compact
                    subtle
                    icon="ChevronDown"
                    accessibilityLabel="下一个匹配"
                    disabled={matchedEntryIndices.length === 0}
                    onPress={() => jumpSearchMatch(1)}
                  />
                  <GitButton
                    colors={colors}
                    compact
                    icon="Filter"
                    label={effectiveTier === "wide" ? "仅看匹配" : undefined}
                    accessibilityLabel="仅显示匹配提交"
                    selected={filterOnlyMatches}
                    onPress={() => setFilterOnlyMatches((v) => !v)}
                  />
                </>
              ) : (
                <GitButton
                  colors={colors}
                  compact
                  label="查找"
                  disabled={!searchText.trim()}
                  onPress={() => openFileHistory(searchText.trim())}
                />
              )}
              <GitButton
                colors={colors}
                compact
                subtle
                icon="X"
                accessibilityLabel="关闭查找栏"
                onPress={() => setSearchMode(null)}
              />
            </View>
            {mode === "path" && path && (
              <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 11, width: "100%" }}>
                文件历史 · {previewRef?.label ?? scopeFullLabels[scope]} · {path}
              </Text>
            )}
          </View>
        )}

        {offset > 0 && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <GitButton colors={colors} compact label="查看较新提交" onPress={history.moveNewer} />
            {commits.length > 0 && (
              <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>
                第 {offset + 1}–{offset + commits.length} 条提交
              </Text>
            )}
          </View>
        )}
        {bodySearch.pending && (
          <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>正在搜索提交正文…</Text>
        )}
        {bodySearch.error && (
          <GitButton colors={colors} compact label="正文搜索失败，点击重试" onPress={bodySearch.retry} />
        )}
        {history.error && (
          <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: 12 }}>
            {formatRpcErrorMessage(history.error)}
          </Text>
        )}
      </View>

      {/* Main Graph Table + Optional Docked Bottom Details Split */}
          {isGit ? (
            <View style={{ flex: 1, minHeight: 0 }}>
              <View style={{ flex: 1, minHeight: 0 }}>
                <TableHeader layout={columnLayout} colors={colors} onResize={handleColumnResize} />
                {list}
              </View>
              {selected && detailsPosition === "docked" && (
                <View
                  style={{
                    height: "45%",
                    minHeight: 210,
                    backgroundColor: colors.surface1,
                    borderTopWidth: 2,
                    borderColor: colors.border,
                  }}
                >
                  <ScrollView>{renderDetailsBody(selected)}</ScrollView>
                </View>
              )}
            </View>
          ) : (
            <Text style={{ color: colors.foregroundMuted, fontSize: 12, padding: 14 }}>
              此工作区没有可用的 Git 仓库。
            </Text>
          )}
        </>
      )}

      {/* Desktop floating right-click context menu */}
      <WebFloatingMenu
        position={contextTarget?.position ?? null}
        items={contextMenuItems}
        colors={colors}
        onClose={() => setContextTarget(null)}
      />

      {/* Native fallback action sheet when long-pressing a commit on mobile */}
      <Modal
        open={!isWeb && contextTarget !== null}
        title={contextTarget ? `提交 ${contextTarget.commit.oid.slice(0, 7)}` : "提交操作"}
        onOpenChange={(open) => !open && setContextTarget(null)}
      >
        <Modal.Content>
          <View style={{ gap: 6 }}>
            {contextMenuItems.map((item) => {
              if ("separator" in item) {
                return <View key={item.id} style={{ height: 1, backgroundColor: colors.border, marginVertical: 2 }} />;
              }
              return (
                <GitButton
                  key={item.id}
                  colors={colors}
                  icon={item.icon}
                  label={item.label}
                  disabled={item.disabled}
                  onPress={() => {
                    setContextTarget(null);
                    item.onSelect();
                  }}
                />
              );
            })}
          </View>
        </Modal.Content>
      </Modal>

      <BranchPicker
        open={showBranches}
        close={() => setShowBranches(false)}
        colors={colors}
        busy={mutation.isPending}
        snapshot={snapshot}
        isolated={workspace?.kind === "worktree"}
        error={actionKind === "switch" && mutation.isError ? formatRpcErrorMessage(mutation.error) : undefined}
        preview={preview}
        onPreview={(ref) => {
          setState({ ...state, preview: ref.name });
          setShowBranches(false);
        }}
        onSwitch={(ref) => mutation.mutate({ kind: "switch", ref: ref.name })}
      />

      <CreateBranchDialog
        colors={colors}
        busy={mutation.isPending}
        draft={branchDraft}
        error={actionKind === "create" && mutation.isError ? formatRpcErrorMessage(mutation.error) : undefined}
        onRename={(name) => setBranchDraft((current) => current && { ...current, name })}
        onSubmit={(name, from) => mutation.mutate({ kind: "create", name, from })}
        close={() => !mutation.isPending && setBranchDraft(null)}
      />

      <Modal open={comparison !== null} title="对比提交" onOpenChange={(open) => !open && setComparison(null)}>
        <Modal.Content>
          {comparison && (
            <View style={{ gap: 10 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                <Text selectable style={{ color: colors.foreground, fontFamily: "monospace", fontSize: 12.5 }}>
                  {comparison.base.slice(0, 10)} → {comparison.target.slice(0, 10)}
                </Text>
                <GitButton
                  colors={colors}
                  compact
                  label="交换方向"
                  icon="ArrowLeftRight"
                  onPress={() => setComparison({ base: comparison.target, target: comparison.base })}
                />
              </View>
              <ChangeDetails
                key={`${comparison.base}/${comparison.target}`}
                workspaceId={workspaceId}
                revisions={comparison}
                colors={colors}
                wide={wideDetails}
                onFileHistory={openFileHistory}
              />
            </View>
          )}
        </Modal.Content>
      </Modal>
    </View>
  );
}
