import type { PluginTheme, RpcOutput } from "@getpaseo/plugin";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  actionModelSettings, gitActionModels, gitActionPatch, gitActionsState, workspaceGitAction,
  workspaceGitActionResult, type ActionResult, type CleanupReport, type GitAction, type SyncPlan,
} from "../shared/git-actions.ts";
import { branchAction } from "../shared/branch-actions.ts";
import { CleanupModal } from "./cleanup-modal.tsx";
import { GitButton } from "./controls.tsx";
import {
  buildFileTree, collectTreeDirPaths, collectTreeFilePaths, flattenFileTree, withAlpha,
} from "./graph-helpers.ts";

type Colors = PluginTheme["colors"];
type IndexFile = RpcOutput<typeof gitActionsState>["files"][number];
type PatchTarget = { path: string; kind: "staged" | "unstaged" | "conflict" };
type Operation = SyncPlan["kind"];

const operationLabel = { pull: "拉取", push: "推送" };
export const gitActionsKey = (hostId: string, workspaceId: string) => ["better-git", hostId, workspaceId, "actions"];

function remoteLabel(plan: SyncPlan) {
  return `${plan.remote}/${plan.ref.slice("refs/heads/".length)}`;
}

function shortModelName(modelId: string) {
  const slash = modelId.indexOf("/");
  return slash >= 0 ? modelId.slice(slash + 1) : modelId;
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

function FileGroup({ title, files, kind, colors, busy, show, stage, stagePaths, batchLabel, onBatchStage }: {
  title: string;
  files: IndexFile[];
  kind: PatchTarget["kind"];
  colors: Colors;
  busy: boolean;
  show: (target: PatchTarget) => void;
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
        return (
          <View
            key={`file:${file.path}`}
            style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingLeft: depth * 10 }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`查看${title}差异 ${file.path}`}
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
                borderColor: "hovered" in pressState && pressState.hovered ? colors.border : "transparent",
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
  const toast = useToast();
  const read = useRpc(gitActionsState);
  const readPatch = useRpc(gitActionPatch);
  const readModels = useRpc(gitActionModels);
  const start = useRpc(workspaceGitAction);
  const result = useRpc(workspaceGitActionResult);
  const fetchRefs = useRpc(branchAction);
  const preference = useSettings(actionModelSettings);
  const [message, setMessage] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [showModels, setShowModels] = useState(false);
  const [pickedModel, setPickedModel] = useState<{ id: string; name?: string }>();
  const [deferred, setDeferred] = useState<
    { kind: "message" | "resolve" | "analyze-cleanup" } | { kind: "merge"; plan: SyncPlan }
  >();
  const [cleanupReport, setCleanupReport] = useState<CleanupReport>();
  const [remotePicker, setRemotePicker] = useState<Operation>();
  const [plan, setPlan] = useState<SyncPlan>();
  const [patch, setPatch] = useState<PatchTarget>();
  const [confirmAbort, setConfirmAbort] = useState(false);

  const stateKey = gitActionsKey(hostId, workspaceId);
  const status = useQuery({ queryKey: stateKey, queryFn: () => read({ workspaceId }), retry: false });
  const state = status.data;
  const modelQuery = useQuery({
    queryKey: ["better-git", hostId, workspaceId, "action-models"],
    queryFn: () => readModels({ workspaceId }),
    enabled: showModels,
    staleTime: 60_000,
    retry: false,
  });
  const model = pickedModel?.id ?? (preference.status === "ready" ? preference.values.hosts[hostId] : undefined) ?? "";
  const matchedModel = modelQuery.data?.find((entry) => entry.id === model);
  const modelName = matchedModel?.name || (pickedModel?.id === model ? pickedModel.name : undefined) || (model ? shortModelName(model) : "");
  const preview = useQuery({
    queryKey: [...stateKey, "patch", patch?.path ?? null, patch?.kind ?? null],
    queryFn: () => readPatch({ workspaceId, ...patch! }),
    enabled: Boolean(patch),
    gcTime: 0,
    retry: false,
  });

  const mutation = useMutation({
    mutationFn: async (action: GitAction | { kind: "fetch" }): Promise<ActionResult> => {
      if (action.kind === "fetch") {
        const { warning } = await fetchRefs({ workspaceId, action });
        return { notice: warning ?? "Fetch 完成。" };
      }
      const { id } = await start({ workspaceId, action });
      for (;;) {
        const job = await result({ workspaceId, id });
        if (job.status === "done") return job.result;
        if (job.status === "error") throw new Error(job.error);
        await new Promise((resolve) => setTimeout(resolve, 550));
      }
    },
    onSuccess: (data, action) => {
      if (data.message) setMessage(data.message);
      if (action.kind === "commit") setMessage("");
      if (data.plan) setPlan(data.plan);
      if (data.cleanup) setCleanupReport(data.cleanup);
      if (action.kind === "apply-cleanup") setCleanupReport(undefined);
      if (action.kind === "merge" || action.kind === "resolve") setExpanded(true);
      if (data.notice) toast.show(data.notice, { variant: "info" });
    },
    onError: (error) => toast.error(error.message),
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

  const runModelAction = (
    action: { kind: "message" | "resolve" | "analyze-cleanup" } | { kind: "merge"; plan: SyncPlan },
    selected: string,
  ) => {
    if (!selected) {
      setDeferred(action);
      setShowModels(true);
      return;
    }
    if (action.kind === "message" && state) mutation.mutate({ kind: "message", model: selected, revision: state.revision });
    if (action.kind === "analyze-cleanup" && state) {
      mutation.mutate({ kind: "analyze-cleanup", model: selected, revision: state.revision });
    }
    if (action.kind === "resolve") mutation.mutate({ kind: "resolve", model: selected });
    if (action.kind === "merge") {
      setPlan(undefined);
      mutation.mutate({ kind: "merge", plan: action.plan, model: selected });
    }
  };

  const selectModel = (selected: string, name?: string) => {
    setPickedModel({ id: selected, name });
    setShowModels(false);
    if (preference.status === "ready") {
      void preference.save({ hosts: { ...preference.values.hosts, [hostId]: selected } }, preference.revision);
    }
    if (deferred) runModelAction(deferred, selected);
    setDeferred(undefined);
  };

  const chooseSync = (operation: Operation) => {
    if (!state) return;
    if (!state.upstream && state.remotes.length > 1) setRemotePicker(operation);
    else mutation.mutate({ kind: "inspect", operation });
  };

  const changeStage = (path: string, kind: "stage" | "unstage") => {
    if (state) mutation.mutate({ kind, path, revision: state.revision });
  };

  const changeStageMany = (paths: string[], kind: "stage-paths" | "unstage-paths") => {
    if (state && paths.length) mutation.mutate({ kind, paths, revision: state.revision });
  };

  const busyText =
    mutation.variables?.kind === "analyze-cleanup"
      ? "AI 检查改动中…"
      : ["message", "merge", "resolve"].includes(mutation.variables?.kind ?? "")
        ? "AI 处理中…"
        : "Git 处理中…";

  return (
    <View style={{ gap: 6, paddingHorizontal: 10, paddingVertical: 7, borderColor: colors.border, borderBottomWidth: 1 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <View style={{ flex: 1, minWidth: 0, alignItems: "flex-start" }}>
          <GitButton colors={colors} icon={expanded ? "ChevronDown" : "ChevronRight"}
            label={`未提交改动${state ? ` · ${state.files.length}` : ""}`} onPress={() => setExpanded(!expanded)} />
        </View>
        <GitButton colors={colors} label="拉取" disabled={busy || !syncReady} onPress={() => chooseSync("pull")} />
        <GitButton colors={colors} label="推送" disabled={busy || !syncReady} onPress={() => chooseSync("push")} />
        <GitButton colors={colors} label="Fetch" disabled={busy || !state?.remotes.length}
          onPress={() => mutation.mutate({ kind: "fetch" })} />
      </View>
      {busy && <Text style={label}>{busyText}</Text>}
      {state?.merge ? (
        <View style={{ gap: 6 }}>
          <Text style={label}>合并 {remoteLabel(state.merge)} · {conflicts.length ? `剩余 ${conflicts.length} 个冲突` : "请审核已暂存的合并差异"}</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
            {conflicts.length > 0 && <>
              <GitButton colors={colors} icon="Sparkles" label="AI 解决冲突" disabled={busy}
                onPress={() => runModelAction({ kind: "resolve" }, model)} />
              <ModelPickerButton colors={colors} modelName={modelName} disabled={busy}
                onPress={() => setShowModels(true)} />
            </>}
            <GitButton colors={colors} label={state.merge.kind === "push" ? "完成合并并推送" : "完成合并"}
              disabled={busy || Boolean(conflicts.length || unstaged.length)}
              onPress={() => mutation.mutate({ kind: "finish", revision: state.revision })} />
            <GitButton colors={colors} label="取消合并" disabled={busy} onPress={() => setConfirmAbort(true)} />
          </View>
        </View>
      ) : (
        <>
          <View
            style={{
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: 6,
              backgroundColor: colors.surface0,
              overflow: "hidden",
            }}
          >
            <TextInput
              accessibilityLabel="提交说明"
              placeholder="输入提交说明"
              placeholderTextColor={colors.foregroundMuted}
              multiline
              maxLength={8000}
              value={message}
              onChangeText={setMessage}
              editable={!busy}
              style={{
                color: colors.foreground,
                paddingHorizontal: 8,
                paddingTop: 7,
                paddingBottom: 6,
                minHeight: 38,
                maxHeight: 92,
                fontSize: 12.5,
              }}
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
                  onPress={() => setShowModels(true)}
                />
              </View>
              <GitButton
                colors={colors}
                compact
                icon="Sparkles"
                label="生成说明"
                accessibilityLabel={staged.length ? "AI 生成提交说明" : "暂存全部改动并生成提交说明"}
                disabled={busy || !messageReady}
                onPress={() => runModelAction({ kind: "message" }, model)}
              />
            </View>
          </View>
          <GitButton colors={colors} icon="Check" selected={commitReady && !!message.trim()}
            label={staged.length ? `提交已暂存的改动 · ${staged.length} 个文件` : "提交 · 先暂存改动"}
            disabled={busy || !commitReady || !message.trim()}
            onPress={() => state && mutation.mutate({ kind: "commit", revision: state.revision, message })} />
          {state?.busyGit && <Text style={label}>请先完成当前 Git 操作。</Text>}
        </>
      )}
      {status.error && <Text accessibilityRole="alert" style={{ color: colors.statusDanger }}>{status.error.message}</Text>}
      {(expanded || state?.merge) && (
        <View style={{ gap: 6 }}>
          {!state?.merge && state && state.files.length > 0 && !conflicts.length && (
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end" }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="AI 检查哪些文件不需要提交"
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={() => runModelAction({ kind: "analyze-cleanup" }, model)}
                style={(pressState) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 6,
                  paddingVertical: 3,
                  borderRadius: 4,
                  backgroundColor: "hovered" in pressState && pressState.hovered ? colors.surface2 : "transparent",
                  opacity: busy ? 0.42 : 1,
                })}
              >
                <Icon name="Filter" size={12} color={colors.foregroundMuted} />
                <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>检查无需提交</Text>
              </Pressable>
            </View>
          )}
          <ScrollView style={{ maxHeight: 220 }} contentContainerStyle={{ gap: 8 }}>
            <FileGroup
              title="冲突"
              files={conflicts}
              kind="conflict"
              colors={colors}
              busy={busy}
              show={setPatch}
              stage={(path) => changeStage(path, "stage")}
            />
            <FileGroup
              title="已暂存"
              files={staged}
              kind="staged"
              colors={colors}
              busy={busy}
              show={setPatch}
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
              show={setPatch}
              stage={(path) => changeStage(path, "stage")}
              stagePaths={(paths) => changeStageMany(paths, "stage-paths")}
              batchLabel="全部暂存"
              onBatchStage={state?.busyGit ? undefined : () => state && mutation.mutate({ kind: "stage-all", revision: state.revision })}
            />
            {state && !state.files.length && <Text style={label}>没有文件改动</Text>}
          </ScrollView>
        </View>
      )}
      <CleanupModal
        colors={colors}
        report={cleanupReport}
        busy={busy}
        onClose={() => setCleanupReport(undefined)}
        onApply={({ unstagePaths, ignorePatterns }) => {
          if (state) mutation.mutate({ kind: "apply-cleanup", revision: state.revision, unstagePaths, ignorePatterns });
        }}
      />
      <Modal title="选择 AI 模型" open={showModels} onOpenChange={(open) => {
        if (!open) { setShowModels(false); setDeferred(undefined); }
      }}>
        <Modal.Content>
          {modelName && (
            <Text style={label}>
              当前：{modelName}{matchedModel ? ` · ${matchedModel.provider}` : ""}
            </Text>
          )}
          {modelQuery.isFetching && <Text style={label}>正在读取此主机的模型…</Text>}
          {modelQuery.error && <GitButton colors={colors} label="读取模型失败，重试" onPress={() => void modelQuery.refetch()} />}
          {modelQuery.data?.length === 0 && <Text style={label}>当前主机没有可用模型。</Text>}
          {modelQuery.data?.map((entry) => (
            <GitButton key={entry.id} colors={colors} label={`${entry.name} · ${entry.provider}`}
              selected={entry.id === model} onPress={() => selectModel(entry.id, entry.name)} />
          ))}
        </Modal.Content>
      </Modal>
      <Modal title="选择远端" open={Boolean(remotePicker)} onOpenChange={(open) => !open && setRemotePicker(undefined)}>
        <Modal.Content>
          {state?.remotes.map((remote) => (
            <GitButton key={remote} colors={colors} label={remote} onPress={() => {
              if (remotePicker) mutation.mutate({ kind: "inspect", operation: remotePicker, remote });
              setRemotePicker(undefined);
            }} />
          ))}
        </Modal.Content>
      </Modal>
      <Modal title={plan ? `${operationLabel[plan.kind]}预览` : "同步预览"}
        open={Boolean(plan && !showModels)} onOpenChange={(open) => { if (!open && !showModels) setPlan(undefined); }}>
        <Modal.Content>
          {plan && <>
            <Text selectable style={{ color: colors.foreground }}>{plan.branch} {plan.kind === "push" ? "→" : "←"} {remoteLabel(plan)}</Text>
            <Text style={label}>本地领先 {plan.ahead} 个提交 · 落后 {plan.behind} 个提交</Text>
            {plan.firstPush && <Text style={label}>首次推送将建立上游跟踪。</Text>}
            {plan.ahead > 0 && plan.behind > 0 ? (
              <View style={{ gap: 6 }}>
                <Text style={label}>两侧都有新提交。合并后可审核结果，再确认完成。</Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                  <GitButton colors={colors} icon="Sparkles" label="合并并让 AI 解决"
                    disabled={busy || Boolean(state?.files.length || state?.busyGit)}
                    onPress={() => runModelAction({ kind: "merge", plan }, model)} />
                  <ModelPickerButton colors={colors} modelName={modelName} disabled={busy}
                    onPress={() => setShowModels(true)} />
                </View>
                {Boolean(state?.files.length) && <Text style={label}>请先提交或保留当前改动。</Text>}
              </View>
            ) : plan.kind === "push" && plan.behind ? (
              <GitButton colors={colors} label="先拉取远端更新" disabled={busy} onPress={() => {
                setPlan(undefined);
                mutation.mutate({ kind: "inspect", operation: "pull", remote: plan.remote });
              }} />
            ) : (
              <GitButton colors={colors} label={`确认${operationLabel[plan.kind]}`} disabled={busy}
                onPress={() => { setPlan(undefined); mutation.mutate({ kind: "sync", plan }); }} />
            )}
          </>}
        </Modal.Content>
      </Modal>
      <Modal title={patch?.path ?? "查看差异"} open={Boolean(patch)} onOpenChange={(open) => !open && setPatch(undefined)}>
        <Modal.Content>
          {preview.isFetching && <Text style={label}>正在读取差异…</Text>}
          {preview.error && <Text style={{ color: colors.statusDanger }}>{preview.error.message}</Text>}
          {preview.data && <>
            {preview.data.truncated && <Text style={label}>预览已截断</Text>}
            <Text selectable style={{ color: colors.foreground, fontFamily: "monospace", fontSize: 12 }}>
              {preview.data.text || "没有可显示的文本差异。"}
            </Text>
          </>}
        </Modal.Content>
      </Modal>
      <Modal title="取消本次合并" open={confirmAbort} onOpenChange={setConfirmAbort}>
        <Modal.Content>
          <Text style={label}>撤销本次合并和已经应用的冲突解决结果，回到合并前。</Text>
          <GitButton colors={colors} label="确认取消合并" disabled={busy} onPress={() => {
            setConfirmAbort(false);
            if (state) mutation.mutate({ kind: "abort", revision: state.revision });
          }} />
        </Modal.Content>
      </Modal>
    </View>
  );
}
