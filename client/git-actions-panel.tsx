import type { PluginTheme, RpcOutput } from "@getpaseo/plugin";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, Text, View, type TextInput as NativeTextInput, type TextStyle } from "react-native";
import {
  actionModelSettings, cancelCommitMessage, gitActionModels, gitActionPatch, gitActionsState, workspaceGitAction,
  workspaceGitActionResult, type ActionResult, type CleanupReport, type GitAction, type HostModelPreference,
  type SyncPlan,
} from "../shared/git-actions.ts";
import { branchAction } from "../shared/branch-actions.ts";
import { formatRpcErrorMessage, GitActionError } from "./action-error.ts";
import { ActionErrorCard } from "./action-error-card.tsx";
import { CleanupReview } from "./cleanup-review.tsx";
import { GitButton, IndeterminateProgressBar, InlineSection, SpinningIcon } from "./controls.tsx";
import {
  buildFileTree, collectTreeDirPaths, collectTreeFilePaths, flattenFileTree, withAlpha,
} from "./graph-helpers.ts";
import {
  formatModelSummary, formatSpeedLabel, formatThinkingLabel, ModelPicker, shortModelName,
  type ModelSelection,
} from "./model-picker.tsx";

type Colors = PluginTheme["colors"];
type IndexFile = RpcOutput<typeof gitActionsState>["files"][number];
type PatchTarget = { path: string; kind: "staged" | "unstaged" | "conflict" };
type Operation = SyncPlan["kind"];
type ModelAction = { kind: "message" | "resolve" | "analyze-cleanup" } | { kind: "merge"; plan: SyncPlan };

const operationLabel = { pull: "拉取", push: "推送" };
export const gitActionsKey = (hostId: string, workspaceId: string) => ["better-git", hostId, workspaceId, "actions"];

function remoteLabel(plan: SyncPlan) {
  return `${plan.remote}/${plan.ref.slice("refs/heads/".length)}`;
}

function ModelPickerButton({ colors, modelName, disabled, compact, onPress }: {
  colors: Colors;
  modelName: string;
  disabled?: boolean;
  compact?: boolean;
  onPress: () => void;
}) {
  const hasModel = Boolean(modelName);
  const display = hasModel ? modelName : "选择模型";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={hasModel ? `切换 AI 模型，当前 ${modelName}` : "选择 AI 模型"}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={(state) => {
        const hovered = "hovered" in state && Boolean(state.hovered);
        return {
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          paddingHorizontal: compact ? 7 : 8,
          paddingVertical: compact ? 4 : 5,
          maxWidth: "100%",
          borderRadius: 5,
          borderWidth: 1,
          borderColor: hovered ? colors.border : withAlpha(colors.border, 0.85),
          backgroundColor: hovered ? colors.surface2 : colors.surface1,
          opacity: disabled ? 0.42 : 1,
        };
      }}
    >
      <Icon name="Bot" size={compact ? 13 : 14} color={hasModel ? colors.foregroundMuted : colors.accent} />
      <Text
        numberOfLines={1}
        ellipsizeMode="tail"
        style={{
          color: hasModel ? colors.foreground : colors.foregroundMuted,
          fontSize: 12,
          flexShrink: 1,
        }}
      >
        {display}
      </Text>
      <Icon name="ChevronDown" size={12} color={colors.foregroundMuted} />
    </Pressable>
  );
}

function ActionIcon({ colors, icon, label, disabled, onPress }: {
  colors: Colors;
  icon: string;
  label: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
      disabled={disabled} onPress={onPress}
      style={{ padding: 7, borderRadius: 5, backgroundColor: colors.surface1, opacity: disabled ? 0.42 : 1 }}>
      <Icon name={icon} size={15} color={colors.foreground} />
    </Pressable>
  );
}

function statusTone(code: string | null, colors: Colors) {
  if (code === "A" || code === "?") return colors.statusSuccess;
  if (code === "D" || code === "U") return colors.statusDanger;
  if (code === "R" || code === "C") return colors.accent;
  return colors.statusWarning;
}

function FileGroup({ title, files, kind, colors, busy, show, patch, stage, stagePaths, batchLabel, onBatchStage }: {
  title: string;
  files: IndexFile[];
  kind: PatchTarget["kind"];
  colors: Colors;
  busy: boolean;
  show: (target: PatchTarget) => void;
  patch: { target: PatchTarget; content: ReactNode } | undefined;
  stage?: (path: string) => void;
  stagePaths?: (paths: string[]) => void;
  batchLabel?: string;
  onBatchStage?: () => void;
}) {
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(() => new Set());
  const tree = useMemo(() => buildFileTree(files), [files]);
  const allDirPaths = useMemo(() => collectTreeDirPaths(tree), [tree]);
  const rows = useMemo(() => flattenFileTree(tree, collapsedDirs), [tree, collapsedDirs]);

  if (!files.length) return null;
  const stageLabel = kind === "staged" ? "取消暂存" : kind === "conflict" ? "标记为已解决" : "暂存";
  const stageIcon = kind === "staged" ? "Minus" : kind === "conflict" ? "Check" : "Plus";
  const allCollapsed = allDirPaths.length > 0 && allDirPaths.every((dir) => collapsedDirs.has(dir));

  const toggleDir = (dirPath: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  return (
    <View style={{ gap: 2 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
        <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>{title} · {files.length}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
          {allDirPaths.length > 0 && (
            <GitButton
              colors={colors}
              compact
              subtle
              icon={allCollapsed ? "FolderOpen" : "FolderClosed"}
              label={allCollapsed ? "展开" : "折叠"}
              accessibilityLabel={allCollapsed ? `展开${title}全部目录` : `折叠${title}全部目录`}
              onPress={() => setCollapsedDirs(allCollapsed ? new Set() : new Set(allDirPaths))}
            />
          )}
          {onBatchStage && batchLabel && (
            <GitButton
              colors={colors}
              compact
              subtle
              icon={stageIcon}
              label={batchLabel}
              disabled={busy}
              onPress={onBatchStage}
            />
          )}
        </View>
      </View>
      {rows.map(({ node, depth }) => {
        if (node.type === "dir") {
          const collapsed = collapsedDirs.has(node.path);
          return (
            <View
              key={`dir:${node.path}`}
              style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingLeft: depth * 10 }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${collapsed ? "展开" : "折叠"}目录 ${node.path}`}
                onPress={() => toggleDir(node.path)}
                style={(pressState) => ({
                  flex: 1,
                  minWidth: 0,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingHorizontal: 6,
                  paddingVertical: 4,
                  borderRadius: 5,
                  backgroundColor: "hovered" in pressState && pressState.hovered ? colors.surface2 : "transparent",
                })}
              >
                <Icon name={collapsed ? "ChevronRight" : "ChevronDown"} size={12} color={colors.foregroundMuted} />
                <Icon name={collapsed ? "Folder" : "FolderOpen"} size={13} color={colors.foregroundMuted} />
                <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 12, flexShrink: 1 }}>
                  {node.name}
                </Text>
                <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>{node.fileCount}</Text>
              </Pressable>
              {stagePaths && (
                <ActionIcon
                  colors={colors}
                  disabled={busy}
                  icon={stageIcon}
                  label={`${stageLabel}目录 ${node.path}`}
                  onPress={() => stagePaths(collectTreeFilePaths(node))}
                />
              )}
            </View>
          );
        }
        const file = node.file;
        const code = kind === "conflict" ? "U" : file[kind];
        const patchOpen = patch?.target.kind === kind && patch.target.path === file.path;
        return (
          <View key={`file:${file.path}`} style={{ paddingLeft: depth * 10, gap: 4 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`查看${title}差异 ${file.path}`}
                accessibilityState={{ expanded: patchOpen }}
                onPress={() => show({ path: file.path, kind })}
                style={(pressState) => ({
                  flex: 1,
                  minWidth: 0,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  paddingHorizontal: 7,
                  paddingVertical: 5,
                  borderRadius: 5,
                  borderWidth: 1,
                  borderColor: patchOpen ? colors.accent : "hovered" in pressState && pressState.hovered ? colors.border : "transparent",
                  backgroundColor: "hovered" in pressState && pressState.hovered ? colors.surface2 : colors.surface1,
                })}
              >
                <Text
                  style={{
                    color: statusTone(code, colors),
                    fontSize: 11,
                    fontFamily: "monospace",
                    fontWeight: "700",
                    width: 12,
                    textAlign: "center",
                  }}
                >
                  {code}
                </Text>
                <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 12, flex: 1, minWidth: 0 }}>
                  {node.name}
                </Text>
              </Pressable>
              {stage && (
                <ActionIcon
                  colors={colors}
                  disabled={busy}
                  icon={stageIcon}
                  label={`${stageLabel} ${file.path}`}
                  onPress={() => stage(file.path)}
                />
              )}
            </View>
            {patchOpen && patch?.content}
          </View>
        );
      })}
    </View>
  );
}

export function GitActionsPanel({ hostId, workspaceId, colors, onChange }: {
  hostId: string;
  workspaceId: string;
  colors: Colors;
  onChange: () => Promise<void>;
}) {
  const read = useRpc(gitActionsState);
  const readPatch = useRpc(gitActionPatch);
  const readModels = useRpc(gitActionModels);
  const start = useRpc(workspaceGitAction);
  const result = useRpc(workspaceGitActionResult);
  const cancelMessage = useRpc(cancelCommitMessage);
  const fetchRefs = useRpc(branchAction);
  const preference = useSettings(actionModelSettings);
  const [message, setMessage] = useState("");
  const [messageJobId, setMessageJobId] = useState<string>();
  const [composerFocused, setComposerFocused] = useState(false);
  const messageInputRef = useRef<NativeTextInput>(null);
  const [expanded, setExpanded] = useState(false);
  const [modelPicker, setModelPicker] = useState<ModelAction["kind"]>();
  const [pickedModel, setPickedModel] = useState<{ hostId: string; selection: ModelSelection }>();
  const [deferred, setDeferred] = useState<ModelAction>();
  const [cleanupReport, setCleanupReport] = useState<CleanupReport>();
  const [remotePicker, setRemotePicker] = useState<Operation>();
  const [plan, setPlan] = useState<SyncPlan>();
  const [patch, setPatch] = useState<PatchTarget>();
  const [confirmAbort, setConfirmAbort] = useState(false);
  const [skipHooks, setSkipHooks] = useState(false);

  const stateKey = gitActionsKey(hostId, workspaceId);
  const status = useQuery({ queryKey: stateKey, queryFn: () => read({ workspaceId }), retry: false });
  const state = status.data;
  const modelQuery = useQuery({
    queryKey: ["better-git", hostId, workspaceId, "action-models"],
    queryFn: () => readModels({ workspaceId }),
    enabled: Boolean(modelPicker),
    staleTime: 60_000,
    retry: false,
  });
  const savedPreference = preference.status === "ready" ? preference.values.hosts[hostId] : undefined;
  const localSelection = pickedModel?.hostId === hostId ? pickedModel.selection : undefined;
  const currentSelection: ModelSelection = localSelection ?? {
    model: savedPreference?.model ?? "",
    thinkingOptionId: savedPreference?.thinkingOptionId,
    speed: savedPreference?.speed,
  };
  const model = currentSelection.model;
  const matchedModel = modelQuery.data?.find((entry) => entry.id === model);
  const baseModelName = matchedModel?.name
    || (localSelection?.model === model ? localSelection.name : undefined)
    || (model ? shortModelName(model) : "");
  const modelName = formatModelSummary(
    baseModelName,
    formatThinkingLabel(currentSelection.thinkingOptionId, matchedModel?.thinkingOptions),
    formatSpeedLabel(currentSelection.speed),
  );
  const patchQuery = useQuery({
    queryKey: [...stateKey, "patch", patch?.path ?? null, patch?.kind ?? null],
    queryFn: () => readPatch({ workspaceId, ...patch! }),
    enabled: Boolean(patch && (expanded || state?.merge)),
    gcTime: 0,
    retry: false,
  });

  const stopMessage = useMutation({
    mutationFn: (id: string) => cancelMessage({ workspaceId, id }),
  });
  const mutation = useMutation({
    mutationFn: async (action: GitAction | { kind: "fetch" }): Promise<ActionResult> => {
      if (action.kind === "fetch") {
        const { warning } = await fetchRefs({ workspaceId, action });
        return { notice: warning ?? "Fetch 完成。" };
      }
      const { id } = await start({ workspaceId, action });
      if (action.kind === "message") setMessageJobId(id);
      try {
        for (let attempt = 0; ; attempt++) {
          const job = await result({ workspaceId, id });
          if (job.status === "done") return job.result;
          if (job.status === "cancelled") return { notice: "已中断生成提交说明。" };
          if (job.status === "error") {
            throw new GitActionError(job.error, {
              canRetryNoVerify: job.canRetryNoVerify,
              timedOut: job.timedOut,
            });
          }
          await new Promise((resolve) => setTimeout(resolve, attempt < 4 ? 150 : 550));
        }
      } finally {
        if (action.kind === "message") setMessageJobId(undefined);
      }
    },
    onSuccess: (data, action) => {
      if (data.message) setMessage(data.message);
      if (action.kind === "commit") {
        setMessage("");
        setSkipHooks(false);
      }
      if (data.plan) setPlan(data.plan);
      if (data.cleanup) setCleanupReport(data.cleanup);
      if (action.kind === "apply-cleanup") setCleanupReport(undefined);
      if (action.kind === "merge" || action.kind === "resolve") setExpanded(true);
      if (action.kind === "finish" || action.kind === "abort") setConfirmAbort(false);
    },
    onSettled: onChange,
  });

  const busy = mutation.isPending;
  const staged = state?.files.filter((file) => file.staged) ?? [];
  const unstaged = state?.files.filter((file) => file.unstaged) ?? [];
  const conflicts = state?.files.filter((file) => file.conflict) ?? [];
  const commitReady = Boolean(state?.branch && staged.length && !state.busyGit);
  const messageReady = Boolean(state?.branch && state.files.length && !state.busyGit && !conflicts.length);
  const syncReady = Boolean(state?.branch && state.remotes.length && !state.busyGit);
  const label = { color: colors.foregroundMuted, fontSize: 12 };

  const runModelAction = (action: ModelAction, selected: ModelSelection) => {
    if (!selected.model) {
      setDeferred(action);
      setModelPicker(action.kind);
      return;
    }
    if (modelPicker === action.kind) closeModelPicker();
    const modelArgs = {
      model: selected.model,
      ...(selected.thinkingOptionId ? { thinkingOptionId: selected.thinkingOptionId } : {}),
      ...(selected.speed ? { speed: selected.speed } : {}),
    };
    if (action.kind === "message" && state) mutation.mutate({ kind: "message", ...modelArgs, revision: state.revision });
    if (action.kind === "analyze-cleanup" && state) {
      mutation.mutate({ kind: "analyze-cleanup", ...modelArgs, revision: state.revision });
    }
    if (action.kind === "resolve") mutation.mutate({ kind: "resolve", ...modelArgs });
    if (action.kind === "merge") {
      setPlan(undefined);
      mutation.mutate({ kind: "merge", plan: action.plan, ...modelArgs });
    }
  };

  const confirmModel = (selected: ModelSelection) => {
    setPickedModel({ hostId, selection: selected });
    closeModelPicker();
    if (preference.status === "ready") {
      const nextHostPref: HostModelPreference = {
        model: selected.model,
        ...(selected.thinkingOptionId ? { thinkingOptionId: selected.thinkingOptionId } : {}),
        ...(selected.speed ? { speed: selected.speed } : {}),
      };
      void preference.save({ hosts: { ...preference.values.hosts, [hostId]: nextHostPref } }, preference.revision);
    }
    if (deferred) runModelAction(deferred, selected);
  };

  const closeModelPicker = () => {
    setModelPicker(undefined);
    setDeferred(undefined);
  };

  const toggleModelPicker = (kind: ModelAction["kind"]) => {
    setDeferred(undefined);
    setModelPicker(modelPicker === kind ? undefined : kind);
  };

  const closeSync = () => {
    setPlan(undefined);
    setRemotePicker(undefined);
    if (modelPicker === "merge") closeModelPicker();
  };

  const chooseSync = (operation: Operation) => {
    if (!state) return;
    closeSync();
    mutation.reset();
    if (!state.upstream && state.remotes.length > 1) setRemotePicker(operation);
    else mutation.mutate({ kind: "inspect", operation });
  };

  const changeStage = (path: string, kind: "stage" | "unstage") => {
    if (state) mutation.mutate({ kind, path, revision: state.revision });
  };

  const changeStageMany = (paths: string[], kind: "stage-paths" | "unstage-paths") => {
    if (state && paths.length) mutation.mutate({ kind, paths, revision: state.revision });
  };

  useEffect(() => {
    if (!busy) return;
    messageInputRef.current?.blur();
    setComposerFocused(false);
  }, [busy]);

  const activeAction = busy ? mutation.variables : undefined;
  const generatingMessage = activeAction?.kind === "message";
  const currentStop = Boolean(messageJobId && stopMessage.variables === messageJobId);
  const stoppingMessage = currentStop && (stopMessage.isPending || stopMessage.isSuccess);
  const analyzingCleanup = activeAction?.kind === "analyze-cleanup";
  const committing = activeAction?.kind === "commit";
  const fetching = activeAction?.kind === "fetch";
  const merging = activeAction?.kind === "merge";
  const pulling =
    (activeAction?.kind === "inspect" && activeAction.operation === "pull") ||
    (activeAction?.kind === "sync" && activeAction.plan.kind === "pull") ||
    (activeAction?.kind === "merge" && activeAction.plan.kind === "pull");
  const pushing =
    (activeAction?.kind === "inspect" && activeAction.operation === "push") ||
    (activeAction?.kind === "sync" && activeAction.plan.kind === "push") ||
    (activeAction?.kind === "merge" && activeAction.plan.kind === "push");
  const resolving = activeAction?.kind === "resolve";
  const finishing = activeAction?.kind === "finish";
  const aborting = activeAction?.kind === "abort";
  const showPanelProgress = busy && !generatingMessage;
  const webNoOutline: TextStyle | undefined =
    Platform.OS === "web"
      ? ({ outlineStyle: "none", outlineWidth: 0, outlineColor: "transparent" } as unknown as TextStyle)
      : undefined;
  const feedbackKind = mutation.variables?.kind;
  const syncFeedback = feedbackKind === "fetch" || feedbackKind === "inspect" || feedbackKind === "sync" ||
    feedbackKind === "merge" || feedbackKind === "resolve" || feedbackKind === "finish" || feedbackKind === "abort";
  const commitFeedback = feedbackKind === "commit" || feedbackKind === "message";
  const canRetryNoVerify = Boolean(
    !busy
    && mutation.error instanceof GitActionError
    && mutation.error.canRetryNoVerify
    && state
    && (
      (feedbackKind === "commit" && commitReady && message.trim())
      || (feedbackKind === "finish" && state.merge && !conflicts.length && !unstaged.length)
    ),
  );
  const retryNoVerify = canRetryNoVerify
    ? () => {
        if (!state) return;
        if (feedbackKind === "commit" && message.trim()) {
          mutation.mutate({ kind: "commit", revision: state.revision, message, noVerify: true });
        } else if (feedbackKind === "finish") {
          mutation.mutate({ kind: "finish", revision: state.revision, noVerify: true });
        }
      }
    : undefined;
  const feedback = !busy && mutation.error ? (
    <ActionErrorCard
      colors={colors}
      error={mutation.error}
      actionKind={feedbackKind}
      busy={busy}
      onClose={() => mutation.reset()}
      onRetryNoVerify={retryNoVerify}
    />
  ) : !busy && mutation.data?.notice ? (
    <Text accessibilityLiveRegion="polite" style={label}>
      {mutation.data.notice}
    </Text>
  ) : null;
  const picker = modelPicker && (
    <ModelPicker
      hostId={hostId}
      workspaceId={workspaceId}
      colors={colors}
      busy={busy}
      models={modelQuery.data}
      modelsLoading={modelQuery.isFetching}
      modelsError={modelQuery.error}
      onRetryModels={() => void modelQuery.refetch()}
      current={{ ...currentSelection, name: baseModelName || undefined }}
      confirmLabel={deferred ? "确认并继续" : "确定"}
      onClose={closeModelPicker}
      onConfirm={confirmModel}
    />
  );
  const openPatch = (target: PatchTarget) => setPatch((current) =>
    current?.path === target.path && current.kind === target.kind ? undefined : target);
  const patchPreview = patch && {
    target: patch,
    content: (
      <InlineSection colors={colors} title={patch.path} onClose={() => setPatch(undefined)}>
        {patchQuery.isFetching && <Text style={label}>正在读取差异…</Text>}
        {patchQuery.error && (
          <Text accessibilityRole="alert" style={{ color: colors.statusDanger }}>
            {formatRpcErrorMessage(patchQuery.error)}
          </Text>
        )}
        {patchQuery.data && (
          <>
            {patchQuery.data.truncated && <Text style={label}>预览已截断</Text>}
            <ScrollView nestedScrollEnabled style={{ flexGrow: 0, maxHeight: 180 }}>
              <Text selectable style={{ color: colors.foreground, fontFamily: "monospace", fontSize: 12 }}>
                {patchQuery.data.text || "没有可显示的文本差异。"}
              </Text>
            </ScrollView>
          </>
        )}
      </InlineSection>
    ),
  };

  return (
    <ScrollView
      style={{ flexGrow: 0, maxHeight: "65%", borderColor: colors.border, borderBottomWidth: 1 }}
      contentContainerStyle={{ position: "relative", gap: 6, paddingHorizontal: 10, paddingVertical: 7 }}
      keyboardShouldPersistTaps="handled"
    >
      <IndeterminateProgressBar color={colors.accent} visible={showPanelProgress} position="top" />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <View style={{ flex: 1, minWidth: 0, alignItems: "flex-start" }}>
          <GitButton colors={colors} icon={expanded ? "ChevronDown" : "ChevronRight"}
            label={`未提交改动${state ? ` · ${state.files.length}` : ""}`} onPress={() => setExpanded(!expanded)} />
        </View>
        <GitButton
          colors={colors}
          label={pulling ? (merging ? "合并中…" : "拉取中…") : "拉取"}
          loading={pulling}
          disabled={busy || !syncReady}
          onPress={() => chooseSync("pull")}
        />
        <GitButton
          colors={colors}
          label={pushing ? (merging ? "合并中…" : "推送中…") : "推送"}
          loading={pushing}
          disabled={busy || !syncReady}
          onPress={() => chooseSync("push")}
        />
        <GitButton
          colors={colors}
          label={fetching ? "Fetch…" : "Fetch"}
          loading={fetching}
          disabled={busy || !state?.remotes.length}
          onPress={() => {
            closeSync();
            mutation.mutate({ kind: "fetch" });
          }}
        />
      </View>
      {remotePicker && (
        <InlineSection colors={colors} title={`${operationLabel[remotePicker]} · 选择远端`} onClose={closeSync}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
            {state?.remotes.map((remote) => (
              <GitButton key={remote} colors={colors} label={remote} disabled={busy} onPress={() => {
                setRemotePicker(undefined);
                mutation.mutate({ kind: "inspect", operation: remotePicker, remote });
              }} />
            ))}
          </View>
        </InlineSection>
      )}
      {plan && (
        <InlineSection colors={colors} title={`${operationLabel[plan.kind]}预览`} onClose={closeSync}>
          <Text selectable style={{ color: colors.foreground }}>{plan.branch} {plan.kind === "push" ? "→" : "←"} {remoteLabel(plan)}</Text>
          <Text style={label}>本地领先 {plan.ahead} 个提交 · 落后 {plan.behind} 个提交</Text>
          {plan.firstPush && <Text style={label}>首次推送将建立上游跟踪。</Text>}
          {plan.ahead > 0 && plan.behind > 0 ? (
            <>
              <Text style={label}>两侧都有新提交。合并后可审核结果，再确认完成。</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                <GitButton colors={colors} icon="Sparkles" label="合并并让 AI 解决"
                  disabled={busy || Boolean(state?.files.length || state?.busyGit)}
                  onPress={() => runModelAction({ kind: "merge", plan }, currentSelection)} />
                <ModelPickerButton colors={colors} modelName={modelName} disabled={busy}
                  onPress={() => toggleModelPicker("merge")} />
              </View>
              {Boolean(state?.files.length) && <Text style={label}>请先提交或保留当前改动。</Text>}
              {modelPicker === "merge" && picker}
            </>
          ) : plan.kind === "push" && plan.behind ? (
            <GitButton colors={colors} label="先拉取远端更新" disabled={busy} onPress={() => {
              closeSync();
              mutation.mutate({ kind: "inspect", operation: "pull", remote: plan.remote });
            }} />
          ) : plan.kind === "pull" && !plan.behind ? (
            <Text style={label}>无需拉取远端更新。</Text>
          ) : (
            <GitButton colors={colors} label={`确认${operationLabel[plan.kind]}`} disabled={busy}
              onPress={() => { closeSync(); mutation.mutate({ kind: "sync", plan }); }} />
          )}
        </InlineSection>
      )}
      {syncFeedback && feedback}
      {state?.merge ? (
        <View style={{ gap: 6 }}>
          <Text style={label}>合并 {remoteLabel(state.merge)} · {conflicts.length ? `剩余 ${conflicts.length} 个冲突` : "请审核已暂存的合并差异"}</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
            {conflicts.length > 0 && <>
              <GitButton
                colors={colors}
                icon="Sparkles"
                label={resolving ? "解决冲突中…" : "AI 解决冲突"}
                loading={resolving}
                disabled={busy}
                onPress={() => runModelAction({ kind: "resolve" }, currentSelection)}
              />
              <ModelPickerButton colors={colors} modelName={modelName} disabled={busy}
                onPress={() => toggleModelPicker("resolve")} />
            </>}
            <GitButton
              colors={colors}
              label={finishing ? "完成中…" : state.merge.kind === "push" ? "完成合并并推送" : "完成合并"}
              loading={finishing}
              disabled={busy || Boolean(conflicts.length || unstaged.length)}
              onPress={() => mutation.mutate({ kind: "finish", revision: state.revision })}
            />
            <GitButton
              colors={colors}
              label={aborting ? "取消中…" : "取消合并"}
              loading={aborting}
              disabled={busy}
              onPress={() => setConfirmAbort(true)}
            />
          </View>
          {conflicts.length > 0 && modelPicker === "resolve" && picker}
          {confirmAbort && (
            <InlineSection colors={colors} title="取消本次合并" onClose={() => setConfirmAbort(false)}>
              <Text style={label}>撤销本次合并和已经应用的冲突解决结果，回到合并前。</Text>
              <GitButton colors={colors} label="确认取消合并" disabled={busy} onPress={() => {
                setConfirmAbort(false);
                mutation.mutate({ kind: "abort", revision: state.revision });
              }} />
            </InlineSection>
          )}
        </View>
      ) : (
        <>
          <View
            style={{
              position: "relative",
              borderWidth: 1,
              borderColor: generatingMessage
                ? withAlpha(colors.accent, 0.7)
                : composerFocused
                  ? colors.accent
                  : colors.border,
              borderRadius: 6,
              backgroundColor: colors.surface0,
              overflow: "hidden",
            }}
          >
            <IndeterminateProgressBar color={colors.accent} visible={generatingMessage} position="top" />
            <TextInput
              ref={messageInputRef}
              accessibilityLabel="提交说明"
              placeholder={generatingMessage ? "AI 正在分析改动并生成提交说明…" : "输入提交说明"}
              placeholderTextColor={generatingMessage ? withAlpha(colors.accent, 0.85) : colors.foregroundMuted}
              multiline
              maxLength={8000}
              value={message}
              onChangeText={setMessage}
              onFocus={() => setComposerFocused(true)}
              onBlur={() => setComposerFocused(false)}
              editable={!busy}
              style={[
                {
                  color: colors.foreground,
                  borderWidth: 0,
                  paddingHorizontal: 8,
                  paddingTop: 7,
                  paddingBottom: 6,
                  minHeight: 38,
                  maxHeight: 92,
                  fontSize: 12.5,
                },
                webNoOutline,
              ]}
            />
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 6,
                paddingHorizontal: 5,
                paddingVertical: 4,
                borderTopWidth: 1,
                borderTopColor: withAlpha(colors.border, 0.65),
              }}
            >
              <View style={{ flex: 1, minWidth: 0, alignItems: "flex-start" }}>
                <ModelPickerButton
                  colors={colors}
                  modelName={modelName}
                  disabled={busy}
                  compact
                  onPress={() => toggleModelPicker("message")}
                />
              </View>
              {generatingMessage ? (
                <GitButton
                  colors={colors}
                  compact
                  icon="Square"
                  label={stoppingMessage ? "中断中…" : "中断"}
                  accessibilityLabel={stoppingMessage ? "正在中断生成提交说明" : "中断生成提交说明"}
                  disabled={!messageJobId}
                  loading={stoppingMessage}
                  onPress={() => messageJobId && stopMessage.mutate(messageJobId)}
                />
              ) : (
                <GitButton
                  colors={colors}
                  compact
                  icon="Sparkles"
                  label="生成说明"
                  accessibilityLabel={staged.length ? "AI 生成提交说明" : "暂存全部改动并生成提交说明"}
                  disabled={busy || !messageReady}
                  onPress={() => runModelAction({ kind: "message" }, currentSelection)}
                />
              )}
            </View>
          </View>
          {modelPicker === "message" && picker}
          <GitButton
            colors={colors}
            icon="Check"
            selected={commitReady && !!message.trim()}
            loading={committing}
            label={
              committing
                ? "提交中…"
                : staged.length
                  ? skipHooks && state?.hasCommitHooks
                    ? `提交已暂存的改动（跳过 Hook）· ${staged.length} 个文件`
                    : `提交已暂存的改动 · ${staged.length} 个文件`
                  : "提交 · 先暂存改动"
            }
            disabled={busy || !commitReady || !message.trim()}
            onPress={() => state && mutation.mutate({
              kind: "commit",
              revision: state.revision,
              message,
              ...(skipHooks && state.hasCommitHooks ? { noVerify: true } : {}),
            })}
          />
          {state?.hasCommitHooks && (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityLabel="跳过 Git Hook（--no-verify）"
              accessibilityState={{ checked: skipHooks, disabled: busy }}
              disabled={busy}
              onPress={() => setSkipHooks((current) => !current)}
              style={(pressState) => ({
                flexDirection: "row",
                alignItems: "center",
                alignSelf: "flex-start",
                gap: 6,
                paddingHorizontal: 4,
                paddingVertical: 2,
                borderRadius: 4,
                opacity: busy ? 0.42 : 1,
                backgroundColor: "hovered" in pressState && pressState.hovered ? colors.surface2 : "transparent",
              })}
            >
              <View
                style={{
                  width: 13,
                  height: 13,
                  borderRadius: 3,
                  borderWidth: 1,
                  borderColor: skipHooks ? colors.statusWarning : colors.border,
                  backgroundColor: skipHooks ? withAlpha(colors.statusWarning, 0.2) : colors.surface0,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {skipHooks && <Icon name="Check" size={9} color={colors.statusWarning} />}
              </View>
              <Text style={{ fontSize: 11.5, color: skipHooks ? colors.statusWarning : colors.foregroundMuted }}>
                跳过 Git Hook（--no-verify）
              </Text>
            </Pressable>
          )}
          {state?.busyGit && <Text style={label}>请先完成当前 Git 操作。</Text>}
          {currentStop && stopMessage.error && (
            <Text accessibilityRole="alert" style={{ ...label, color: colors.statusDanger }}>
              中断请求失败：{formatRpcErrorMessage(stopMessage.error)}
            </Text>
          )}
          {commitFeedback && feedback}
        </>
      )}
      {status.error && (
        <Text selectable accessibilityRole="alert" style={{ color: colors.statusDanger }}>
          {formatRpcErrorMessage(status.error)}
        </Text>
      )}
      {(expanded || state?.merge) && (
        <View style={{ gap: 6 }}>
          {!state?.merge && state && state.files.length > 0 && !conflicts.length && (
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end" }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="AI 检查哪些文件不需要提交"
                accessibilityState={{ disabled: busy, busy: analyzingCleanup }}
                disabled={busy}
                onPress={() => runModelAction({ kind: "analyze-cleanup" }, currentSelection)}
                style={(pressState) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 6,
                  paddingVertical: 3,
                  borderRadius: 4,
                  backgroundColor: analyzingCleanup
                    ? withAlpha(colors.accent, 0.14)
                    : !busy && "hovered" in pressState && pressState.hovered
                      ? colors.surface2
                      : "transparent",
                  opacity: analyzingCleanup ? 0.95 : busy ? 0.42 : 1,
                })}
              >
                {analyzingCleanup ? (
                  <SpinningIcon size={12} color={colors.accent} />
                ) : (
                  <Icon name="Filter" size={12} color={colors.foregroundMuted} />
                )}
                <Text
                  style={{
                    color: analyzingCleanup ? colors.accent : colors.foregroundMuted,
                    fontSize: 11.5,
                  }}
                >
                  {analyzingCleanup ? "AI 检查中…" : "检查无需提交"}
                </Text>
              </Pressable>
            </View>
          )}
          {modelPicker === "analyze-cleanup" && picker}
          {!syncFeedback && !commitFeedback && feedback}
          {cleanupReport && !state?.merge && (
            <CleanupReview
              colors={colors}
              report={cleanupReport}
              busy={busy}
              onClose={() => setCleanupReport(undefined)}
              onApply={({ unstagePaths, ignorePatterns }) => {
                if (state) mutation.mutate({ kind: "apply-cleanup", revision: state.revision, unstagePaths, ignorePatterns });
              }}
            />
          )}
          <View style={{ gap: 8 }}>
            <FileGroup
              title="冲突"
              files={conflicts}
              kind="conflict"
              colors={colors}
              busy={busy}
              show={openPatch}
              patch={patchPreview}
              stage={(path) => changeStage(path, "stage")}
            />
            <FileGroup
              title="已暂存"
              files={staged}
              kind="staged"
              colors={colors}
              busy={busy}
              show={openPatch}
              patch={patchPreview}
              stage={state?.busyGit ? undefined : (path) => changeStage(path, "unstage")}
              stagePaths={state?.busyGit ? undefined : (paths) => changeStageMany(paths, "unstage-paths")}
              batchLabel="全部取消"
              onBatchStage={state?.busyGit ? undefined : () => state && mutation.mutate({ kind: "unstage-all", revision: state.revision })}
            />
            <FileGroup
              title="改动"
              files={unstaged}
              kind="unstaged"
              colors={colors}
              busy={busy}
              show={openPatch}
              patch={patchPreview}
              stage={(path) => changeStage(path, "stage")}
              stagePaths={(paths) => changeStageMany(paths, "stage-paths")}
              batchLabel="全部暂存"
              onBatchStage={state?.busyGit ? undefined : () => state && mutation.mutate({ kind: "stage-all", revision: state.revision })}
            />
            {state && !state.files.length && <Text style={label}>没有文件改动</Text>}
          </View>
        </View>
      )}
    </ScrollView>
  );
}
