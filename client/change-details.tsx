import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { copyText, Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import {
  changeSummary,
  filePatch,
  workingChanges,
  workingPatch,
  type ChangedFile,
  type Revisions,
} from "../shared/diff.ts";
import type { Commit } from "../shared/git.ts";
import { GitButton } from "./controls.tsx";
import { DiffViewport } from "./diff-viewport.tsx";
import {
  buildFileTree,
  buildSideBySideRows,
  flattenFileTree,
  formatFullDate,
  parseUnifiedPatch,
  withAlpha,
} from "./graph-helpers.ts";

type DiffSource =
  | { kind: "revisions"; revisions: Revisions }
  | { kind: "working" };

function statusMeta(status: string, colors: PluginTheme["colors"]) {
  const code = status[0] ?? "M";
  switch (code) {
    case "A":
      return { code: "A", label: "新增", color: colors.statusSuccess };
    case "D":
      return { code: "D", label: "删除", color: colors.statusDanger };
    case "R":
      return { code: "R", label: "重命名", color: colors.accent };
    case "C":
      return { code: "C", label: "复制", color: colors.accent };
    case "?":
      return { code: "U", label: "未跟踪", color: colors.statusSuccess };
    case "U":
      return { code: "!", label: "冲突", color: colors.statusDanger };
    default:
      return { code: "M", label: "修改", color: colors.statusWarning };
  }
}

export function ChangeDetails({
  workspaceId,
  revisions,
  commit,
  colors,
  wide,
  baseOid,
  busy,
  onSetBase,
  onCompareWithBase,
  onCreateBranch,
  onSelectCommit,
  onFileHistory,
  onClose,
}: {
  workspaceId: string;
  revisions: Revisions;
  commit?: Commit;
  colors: PluginTheme["colors"];
  wide: boolean;
  baseOid?: string | null;
  busy?: boolean;
  onSetBase?: () => void;
  onCompareWithBase?: () => void;
  onCreateBranch?: () => void;
  onSelectCommit?: (oid: string) => void;
  onFileHistory: (path: string) => void;
  onClose?: () => void;
}) {
  const read = useRpc(changeSummary);
  const toast = useToast();
  const [selectedFile, setSelectedFile] = useState<ChangedFile | null>(null);
  const [viewMode, setViewMode] = useState<"tree" | "list">("tree");
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(() => new Set());

  const overview = useQuery({
    queryKey: ["better-git", "changes", workspaceId, revisions],
    queryFn: () => read({ workspaceId, ...revisions }),
    staleTime: Infinity,
    retry: false,
  });

  const files = overview.data?.files ?? [];
  const tree = useMemo(() => buildFileTree(files), [files]);
  const flatTree = useMemo(() => flattenFileTree(tree, collapsedDirs), [tree, collapsedDirs]);

  const totals = useMemo(() => {
    let additions = 0;
    let deletions = 0;
    let hasStats = false;
    for (const file of files) {
      if (typeof file.additions === "number") {
        additions += file.additions;
        hasStats = true;
      }
      if (typeof file.deletions === "number") {
        deletions += file.deletions;
        hasStats = true;
      }
    }
    return { additions, deletions, hasStats };
  }, [files]);

  const toggleDir = (dirPath: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  const copyHash = (oid: string) => {
    void copyText(oid)
      .then(() => toast.show(`已复制 ${oid.slice(0, 8)}`, { variant: "success", durationMs: 1800 }))
      .catch(() => toast.error("复制失败"));
  };

  if (overview.isPending) {
    return (
      <View style={{ padding: 14, flexDirection: "row", alignItems: "center", gap: 8 }}>
        <ActivityIndicator size="small" color={colors.accent} />
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>正在读取提交详情…</Text>
      </View>
    );
  }
  if (overview.isError) {
    return (
      <View style={{ padding: 12 }}>
        <QueryError colors={colors} error={overview.error} retry={overview.refetch} />
      </View>
    );
  }

  const { parents, message } = overview.data;
  const isSingleCommit = revisions.base === null;

  const metadataPane = isSingleCommit ? (
    <View
      style={{
        width: wide ? "40%" : "100%",
        maxWidth: wide ? 360 : undefined,
        minWidth: wide ? 240 : undefined,
        padding: 10,
        gap: 8,
        borderRightWidth: wide ? 1 : 0,
        borderBottomWidth: wide ? 0 : 1,
        borderColor: colors.border,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`复制完整哈希 ${revisions.target}`}
          onPress={() => copyHash(revisions.target)}
          style={(state) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
            paddingHorizontal: 5,
            paddingVertical: 2,
            borderRadius: 4,
            backgroundColor: "hovered" in state && state.hovered ? colors.surface2 : "transparent",
          })}
        >
          <Icon name="GitCommitHorizontal" size={13} color={colors.accent} />
          <Text style={{ color: colors.foreground, fontFamily: "monospace", fontSize: 12, fontWeight: "600" }}>
            {revisions.target.slice(0, 10)}
          </Text>
          <Icon name="Copy" size={11} color={colors.foregroundMuted} />
        </Pressable>
        {onClose && (
          <GitButton colors={colors} icon="X" accessibilityLabel="关闭详情" compact subtle onPress={onClose} />
        )}
      </View>

      <View style={{ gap: 4 }}>
        {commit && (
          <>
            <MetaRow label="作者" value={commit.author} colors={colors} />
            <MetaRow label="日期" value={formatFullDate(commit.date)} colors={colors} />
          </>
        )}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: 11, width: 42 }}>父提交</Text>
          {parents.length === 0 ? (
            <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>无（根提交）</Text>
          ) : (
            parents.map((parent) => (
              <Pressable
                key={parent}
                accessibilityRole="button"
                accessibilityLabel={`跳转到父提交 ${parent.slice(0, 7)}`}
                onPress={() => onSelectCommit?.(parent)}
                style={(state) => ({
                  paddingHorizontal: 5,
                  paddingVertical: 1,
                  borderRadius: 3,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: "hovered" in state && state.hovered ? colors.surface2 : colors.surface0,
                })}
              >
                <Text style={{ color: colors.accent, fontSize: 11, fontFamily: "monospace" }}>
                  {parent.slice(0, 7)}
                </Text>
              </Pressable>
            ))
          )}
        </View>
      </View>

      {message !== null && (
        <View
          style={{
            padding: 8,
            borderRadius: 5,
            backgroundColor: colors.surface0,
            borderWidth: 1,
            borderColor: colors.border,
          }}
        >
          <Text selectable style={{ color: colors.foreground, fontSize: 12, lineHeight: 17 }}>
            {message || "（无提交说明）"}
          </Text>
        </View>
      )}

      {(onSetBase || onCompareWithBase || onCreateBranch) && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
          {onSetBase && (
            <GitButton
              colors={colors}
              compact
              icon="Pin"
              label={baseOid === revisions.target ? "已是基准" : "设为基准"}
              selected={baseOid === revisions.target}
              onPress={onSetBase}
            />
          )}
          {onCompareWithBase && baseOid && baseOid !== revisions.target && (
            <GitButton
              colors={colors}
              compact
              icon="GitCompareArrows"
              label={`与 ${baseOid.slice(0, 7)} 对比`}
              onPress={onCompareWithBase}
            />
          )}
          {onCreateBranch && (
            <GitButton
              colors={colors}
              compact
              icon="GitBranchPlus"
              label="新建分支"
              disabled={busy}
              onPress={onCreateBranch}
            />
          )}
        </View>
      )}
    </View>
  ) : null;

  const filesPane = (
    <View style={{ flex: 1, minWidth: 0, padding: 10, gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6, flexWrap: "wrap" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: "600" }}>
            变更文件 ({files.length})
          </Text>
          {totals.hasStats && (
            <View style={{ flexDirection: "row", gap: 4 }}>
              <Text style={{ color: colors.statusSuccess, fontSize: 11, fontFamily: "monospace", fontWeight: "600" }}>
                +{totals.additions}
              </Text>
              <Text style={{ color: colors.statusDanger, fontSize: 11, fontFamily: "monospace", fontWeight: "600" }}>
                -{totals.deletions}
              </Text>
            </View>
          )}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <GitButton
            colors={colors}
            compact
            icon="FolderTree"
            label="树形"
            selected={viewMode === "tree"}
            onPress={() => setViewMode("tree")}
          />
          <GitButton
            colors={colors}
            compact
            icon="List"
            label="列表"
            selected={viewMode === "list"}
            onPress={() => setViewMode("list")}
          />
        </View>
      </View>

      {files.length === 0 ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12, paddingVertical: 6 }}>没有文件变更</Text>
      ) : (
        <View
          style={{
            borderRadius: 5,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface0,
            overflow: "hidden",
          }}
        >
          {viewMode === "tree"
            ? flatTree.map(({ node, depth }) => {
              if (node.type === "dir") {
                const collapsed = collapsedDirs.has(node.path);
                return (
                  <Pressable
                    key={`dir:${node.path}`}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: !collapsed }}
                    onPress={() => toggleDir(node.path)}
                    style={(state) => ({
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                      paddingVertical: 4,
                      paddingLeft: 8 + depth * 14,
                      paddingRight: 8,
                      backgroundColor: "hovered" in state && state.hovered ? colors.surface1 : "transparent",
                    })}
                  >
                    <Icon name={collapsed ? "ChevronRight" : "ChevronDown"} size={12} color={colors.foregroundMuted} />
                    <Icon name={collapsed ? "Folder" : "FolderOpen"} size={13} color={colors.foregroundMuted} />
                    <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 12, flex: 1 }}>
                      {node.name}
                    </Text>
                    <Text style={{ color: colors.foregroundMuted, fontSize: 10.5 }}>{node.fileCount}</Text>
                  </Pressable>
                );
              }
              return (
                <FileRow
                  key={`file:${node.file.path}`}
                  file={node.file}
                  displayName={node.name}
                  depth={depth}
                  selected={selectedFile?.path === node.file.path}
                  colors={colors}
                  onPress={() => setSelectedFile((curr) => (curr?.path === node.file.path ? null : node.file))}
                  onFileHistory={onFileHistory}
                />
              );
            })
            : files.map((file) => (
              <FileRow
                key={`list:${file.path}`}
                file={file}
                displayName={file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}
                depth={0}
                selected={selectedFile?.path === file.path}
                colors={colors}
                onPress={() => setSelectedFile((curr) => (curr?.path === file.path ? null : file))}
                onFileHistory={onFileHistory}
              />
            ))}
        </View>
      )}
    </View>
  );

  return (
    <View style={{ gap: 0 }}>
      <View style={{ flexDirection: wide && isSingleCommit ? "row" : "column" }}>
        {metadataPane}
        {filesPane}
      </View>
      {selectedFile && (
        <View style={{ paddingHorizontal: 10, paddingBottom: 10 }}>
          <PatchViewer
            workspaceId={workspaceId}
            source={{ kind: "revisions", revisions }}
            file={selectedFile}
            colors={colors}
            wide={wide}
            onFileHistory={onFileHistory}
            onClose={() => setSelectedFile(null)}
          />
        </View>
      )}
    </View>
  );
}

/**
 * Details view for the virtual "Uncommitted Changes" top row.
 */
export function WorkingChangesDetails({
  workspaceId,
  colors,
  wide,
  onFileHistory,
  onClose,
}: {
  workspaceId: string;
  colors: PluginTheme["colors"];
  wide: boolean;
  onFileHistory: (path: string) => void;
  onClose?: () => void;
}) {
  const read = useRpc(workingChanges);
  const [selectedFile, setSelectedFile] = useState<ChangedFile | null>(null);
  const [viewMode, setViewMode] = useState<"tree" | "list">("tree");
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(() => new Set());

  const query = useQuery({
    queryKey: ["better-git", "working-changes", workspaceId],
    queryFn: () => read({ workspaceId }),
    retry: false,
  });

  const files = query.data?.files ?? [];
  const tree = useMemo(() => buildFileTree(files), [files]);
  const flatTree = useMemo(() => flattenFileTree(tree, collapsedDirs), [tree, collapsedDirs]);

  const toggleDir = (dirPath: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  if (query.isPending) {
    return (
      <View style={{ padding: 14, flexDirection: "row", alignItems: "center", gap: 8 }}>
        <ActivityIndicator size="small" color={colors.accent} />
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>正在读取工作区改动…</Text>
      </View>
    );
  }
  if (query.isError) {
    return (
      <View style={{ padding: 12 }}>
        <QueryError colors={colors} error={query.error} retry={query.refetch} />
      </View>
    );
  }

  return (
    <View style={{ padding: 10, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Icon name="FilePenLine" size={14} color={colors.statusWarning} />
          <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: "600" }}>
            工作区未提交改动 ({files.length})
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <GitButton colors={colors} compact icon="FolderTree" label="树形" selected={viewMode === "tree"} onPress={() => setViewMode("tree")} />
          <GitButton colors={colors} compact icon="List" label="列表" selected={viewMode === "list"} onPress={() => setViewMode("list")} />
          {onClose && <GitButton colors={colors} compact subtle icon="X" accessibilityLabel="关闭详情" onPress={onClose} />}
        </View>
      </View>

      {files.length === 0 ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>工作区已干净。</Text>
      ) : (
        <View
          style={{
            borderRadius: 5,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface0,
            overflow: "hidden",
          }}
        >
          {viewMode === "tree"
            ? flatTree.map(({ node, depth }) => {
              if (node.type === "dir") {
                const collapsed = collapsedDirs.has(node.path);
                return (
                  <Pressable
                    key={`wdir:${node.path}`}
                    accessibilityRole="button"
                    onPress={() => toggleDir(node.path)}
                    style={(state) => ({
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                      paddingVertical: 4,
                      paddingLeft: 8 + depth * 14,
                      paddingRight: 8,
                      backgroundColor: "hovered" in state && state.hovered ? colors.surface1 : "transparent",
                    })}
                  >
                    <Icon name={collapsed ? "ChevronRight" : "ChevronDown"} size={12} color={colors.foregroundMuted} />
                    <Icon name={collapsed ? "Folder" : "FolderOpen"} size={13} color={colors.foregroundMuted} />
                    <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 12, flex: 1 }}>{node.name}</Text>
                    <Text style={{ color: colors.foregroundMuted, fontSize: 10.5 }}>{node.fileCount}</Text>
                  </Pressable>
                );
              }
              return (
                <FileRow
                  key={`wfile:${node.file.path}`}
                  file={node.file}
                  displayName={node.name}
                  depth={depth}
                  selected={selectedFile?.path === node.file.path}
                  colors={colors}
                  onPress={() => setSelectedFile((curr) => (curr?.path === node.file.path ? null : node.file))}
                  onFileHistory={onFileHistory}
                />
              );
            })
            : files.map((file) => (
              <FileRow
                key={`wlist:${file.path}`}
                file={file}
                displayName={file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}
                depth={0}
                selected={selectedFile?.path === file.path}
                colors={colors}
                onPress={() => setSelectedFile((curr) => (curr?.path === file.path ? null : file))}
                onFileHistory={onFileHistory}
              />
            ))}
        </View>
      )}

      {selectedFile && (
        <PatchViewer
          workspaceId={workspaceId}
          source={{ kind: "working" }}
          file={selectedFile}
          colors={colors}
          wide={wide}
          onFileHistory={onFileHistory}
          onClose={() => setSelectedFile(null)}
        />
      )}
    </View>
  );
}

function MetaRow({ label, value, colors }: { label: string; value: string; colors: PluginTheme["colors"] }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Text style={{ color: colors.foregroundMuted, fontSize: 11, width: 42 }}>{label}</Text>
      <Text selectable numberOfLines={1} style={{ color: colors.foreground, fontSize: 11.5, flex: 1 }}>
        {value}
      </Text>
    </View>
  );
}

function FileRow({
  file,
  displayName,
  depth,
  selected,
  colors,
  onPress,
  onFileHistory,
}: {
  file: ChangedFile;
  displayName: string;
  depth: number;
  selected: boolean;
  colors: PluginTheme["colors"];
  onPress: () => void;
  onFileHistory: (path: string) => void;
}) {
  const meta = statusMeta(file.status, colors);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={(state) => {
        const hovered = "hovered" in state && Boolean(state.hovered);
        return {
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingVertical: 4,
          paddingLeft: 10 + depth * 14,
          paddingRight: 6,
          backgroundColor: selected
            ? withAlpha(colors.accent, 0.16)
            : hovered
              ? colors.surface1
              : "transparent",
        };
      }}
    >
      <View
        style={{
          width: 16,
          height: 16,
          borderRadius: 3,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: withAlpha(meta.color, 0.18),
        }}
      >
        <Text style={{ color: meta.color, fontSize: 10, fontWeight: "700", fontFamily: "monospace" }}>
          {meta.code}
        </Text>
      </View>
      <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 12, flex: 1, minWidth: 0 }}>
        {displayName}
        {file.staged ? " · 已暂存" : ""}
      </Text>
      {(file.additions != null || file.deletions != null) && (
        <View style={{ flexDirection: "row", gap: 4 }}>
          {file.additions != null && file.additions > 0 && (
            <Text style={{ color: colors.statusSuccess, fontSize: 11, fontFamily: "monospace" }}>
              +{file.additions}
            </Text>
          )}
          {file.deletions != null && file.deletions > 0 && (
            <Text style={{ color: colors.statusDanger, fontSize: 11, fontFamily: "monospace" }}>
              -{file.deletions}
            </Text>
          )}
        </View>
      )}
      {file.status !== "?" && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`查看 ${file.path} 的历史`}
          onPress={(event) => {
            event.stopPropagation?.();
            onFileHistory(file.path);
          }}
          style={(state) => ({
            padding: 3,
            borderRadius: 4,
            backgroundColor: "hovered" in state && state.hovered ? colors.surface2 : "transparent",
          })}
        >
          <Icon name="History" size={12} color={colors.foregroundMuted} />
        </Pressable>
      )}
    </Pressable>
  );
}

function PatchViewer({
  workspaceId,
  source,
  file,
  colors,
  wide,
  onFileHistory,
  onClose,
}: {
  workspaceId: string;
  source: DiffSource;
  file: ChangedFile;
  colors: PluginTheme["colors"];
  wide: boolean;
  onFileHistory: (path: string) => void;
  onClose: () => void;
}) {
  const readRevisionPatch = useRpc(filePatch);
  const readWorkPatch = useRpc(workingPatch);
  const [diffMode, setDiffMode] = useState<"unified" | "split">("unified");

  const patch = useQuery({
    queryKey: ["better-git", "patch", workspaceId, source, file.path, file.previousPath, file.staged],
    queryFn: () =>
      source.kind === "revisions"
        ? readRevisionPatch({ workspaceId, ...source.revisions, file })
        : readWorkPatch({ workspaceId, file }),
    staleTime: source.kind === "revisions" ? Infinity : 0,
    gcTime: 0,
    retry: false,
  });

  const parsed = useMemo(() => parseUnifiedPatch(patch.data?.text ?? ""), [patch.data?.text]);
  const splitRows = useMemo(
    () => (diffMode === "split" && wide ? buildSideBySideRows(parsed) : []),
    [diffMode, wide, parsed],
  );
  const meta = statusMeta(file.status, colors);

  const addBg = withAlpha(colors.statusSuccess, 0.14);
  const delBg = withAlpha(colors.statusDanger, 0.14);
  const hunkBg = withAlpha(colors.accent, 0.12);

  return (
    <View
      style={{
        borderRadius: 6,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface0,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
          paddingHorizontal: 10,
          paddingVertical: 6,
          backgroundColor: colors.surface1,
          borderBottomWidth: 1,
          borderColor: colors.border,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
          <Text style={{ color: meta.color, fontSize: 11, fontWeight: "700", fontFamily: "monospace" }}>
            {meta.code}
          </Text>
          <Text numberOfLines={1} selectable style={{ color: colors.foreground, fontSize: 12, flex: 1 }}>
            {file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          {wide && (
            <>
              <GitButton colors={colors} compact label="单栏" selected={diffMode === "unified"} onPress={() => setDiffMode("unified")} />
              <GitButton colors={colors} compact label="并排" selected={diffMode === "split"} onPress={() => setDiffMode("split")} />
            </>
          )}
          {file.status !== "?" && (
            <GitButton colors={colors} compact icon="History" label="文件历史" onPress={() => onFileHistory(file.path)} />
          )}
          {file.previousPath && (
            <GitButton colors={colors} compact label="原路径历史" onPress={() => onFileHistory(file.previousPath!)} />
          )}
          <GitButton colors={colors} compact subtle icon="X" accessibilityLabel="关闭 Diff" onPress={onClose} />
        </View>
      </View>

      {patch.isPending ? (
        <View style={{ padding: 14, flexDirection: "row", alignItems: "center", gap: 8 }}>
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>正在加载 Diff…</Text>
        </View>
      ) : patch.isError ? (
        <View style={{ padding: 10 }}>
          <QueryError colors={colors} error={patch.error} retry={patch.refetch} />
        </View>
      ) : parsed.length === 0 ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12, padding: 10 }}>无逐行差异</Text>
      ) : (
        <DiffViewport key={`${file.path}:${diffMode}:${wide}`} text={patch.data.text}
          split={diffMode === "split" && wide} count={diffMode === "split" && wide ? splitRows.length : parsed.length}>
          {index => {
                  if (diffMode === "split" && wide) {
                    const row = splitRows[index];
                    if (row.kind === "banner") {
                      return (
                        <View
                          key={index}
                          style={{
                            paddingHorizontal: 10,
                            paddingVertical: 2,
                            backgroundColor: row.bannerKind === "hunk" ? hunkBg : colors.surface1,
                          }}
                        >
                          <Text
                            selectable
                            style={{
                              fontFamily: "monospace",
                              fontSize: 11.5,
                              color: row.bannerKind === "hunk" ? colors.accent : colors.foregroundMuted,
                            }}
                          >
                            {row.text}
                          </Text>
                        </View>
                      );
                    }
                    return (
                      <View key={index} style={{ flexDirection: "row", minWidth: "100%" }}>
                        <View
                          style={{
                            flex: 1,
                            minWidth: 320,
                            flexDirection: "row",
                            borderRightWidth: 1,
                            borderColor: colors.border,
                            backgroundColor: row.left?.kind === "del" ? delBg : "transparent",
                          }}
                        >
                          <Text
                            style={{
                              width: 40,
                              paddingHorizontal: 5,
                              textAlign: "right",
                              fontFamily: "monospace",
                              fontSize: 11,
                              color: colors.foregroundMuted,
                            }}
                          >
                            {row.left?.oldLine ?? ""}
                          </Text>
                          <Text
                            style={{
                              width: 14,
                              textAlign: "center",
                              fontFamily: "monospace",
                              fontSize: 11.5,
                              color: row.left?.kind === "del" ? colors.statusDanger : colors.foregroundMuted,
                            }}
                          >
                            {row.left?.kind === "del" ? "-" : " "}
                          </Text>
                          <Text
                            selectable
                            style={{
                              flex: 1,
                              paddingRight: 8,
                              fontFamily: "monospace",
                              fontSize: 11.5,
                              lineHeight: 18,
                              color: row.left?.kind === "del" ? colors.statusDanger : colors.foreground,
                            }}
                          >
                            {row.left?.text ?? ""}
                          </Text>
                        </View>
                        <View
                          style={{
                            flex: 1,
                            minWidth: 320,
                            flexDirection: "row",
                            backgroundColor: row.right?.kind === "add" ? addBg : "transparent",
                          }}
                        >
                          <Text
                            style={{
                              width: 40,
                              paddingHorizontal: 5,
                              textAlign: "right",
                              fontFamily: "monospace",
                              fontSize: 11,
                              color: colors.foregroundMuted,
                            }}
                          >
                            {row.right?.newLine ?? ""}
                          </Text>
                          <Text
                            style={{
                              width: 14,
                              textAlign: "center",
                              fontFamily: "monospace",
                              fontSize: 11.5,
                              color: row.right?.kind === "add" ? colors.statusSuccess : colors.foregroundMuted,
                            }}
                          >
                            {row.right?.kind === "add" ? "+" : " "}
                          </Text>
                          <Text
                            selectable
                            style={{
                              flex: 1,
                              paddingRight: 8,
                              fontFamily: "monospace",
                              fontSize: 11.5,
                              lineHeight: 18,
                              color: row.right?.kind === "add" ? colors.statusSuccess : colors.foreground,
                            }}
                          >
                            {row.right?.text ?? ""}
                          </Text>
                        </View>
                      </View>
                    );
                  } else {
                    const line = parsed[index];
                    if (line.kind === "hunk" || line.kind === "meta") {
                      return (
                        <View
                          key={index}
                          style={{
                            paddingHorizontal: 10,
                            paddingVertical: 2,
                            backgroundColor: line.kind === "hunk" ? hunkBg : colors.surface1,
                          }}
                        >
                          <Text
                            selectable
                            style={{
                              fontFamily: "monospace",
                              fontSize: 11.5,
                              color: line.kind === "hunk" ? colors.accent : colors.foregroundMuted,
                            }}
                          >
                            {line.text}
                          </Text>
                        </View>
                      );
                    }
                    const bg = line.kind === "add" ? addBg : line.kind === "del" ? delBg : "transparent";
                    const textColor =
                      line.kind === "add"
                        ? colors.statusSuccess
                        : line.kind === "del"
                          ? colors.statusDanger
                          : colors.foreground;
                    return (
                      <View key={index} style={{ flexDirection: "row", backgroundColor: bg }}>
                        <Text
                          style={{
                            width: 40,
                            paddingHorizontal: 5,
                            textAlign: "right",
                            fontFamily: "monospace",
                            fontSize: 11,
                            lineHeight: 18,
                            color: colors.foregroundMuted,
                          }}
                        >
                          {line.oldLine ?? ""}
                        </Text>
                        <Text
                          style={{
                            width: 40,
                            paddingHorizontal: 5,
                            textAlign: "right",
                            fontFamily: "monospace",
                            fontSize: 11,
                            lineHeight: 18,
                            color: colors.foregroundMuted,
                            borderRightWidth: 1,
                            borderColor: withAlpha(colors.border, 0.5),
                          }}
                        >
                          {line.newLine ?? ""}
                        </Text>
                        <Text
                          style={{
                            width: 16,
                            textAlign: "center",
                            fontFamily: "monospace",
                            fontSize: 11.5,
                            lineHeight: 18,
                            color: textColor,
                          }}
                        >
                          {line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}
                        </Text>
                        <Text
                          selectable
                          style={{
                            flex: 1,
                            paddingRight: 12,
                            fontFamily: "monospace",
                            fontSize: 11.5,
                            lineHeight: 18,
                            color: colors.foreground,
                          }}
                        >
                          {line.text}
                        </Text>
                      </View>
                    );
                  }
          }}
        </DiffViewport>
      )}
      {patch.data?.truncated && (
        <View style={{ paddingHorizontal: 10, paddingVertical: 5, backgroundColor: colors.surface1, borderTopWidth: 1, borderColor: colors.border }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>Diff 较长，已截断显示。</Text>
        </View>
      )}
    </View>
  );
}

function QueryError({
  colors,
  error,
  retry,
}: {
  colors: PluginTheme["colors"];
  error: Error;
  retry: () => unknown;
}) {
  return (
    <View style={{ gap: 6 }}>
      <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: 12 }}>
        {error.message}
      </Text>
      <GitButton colors={colors} compact label="重试" onPress={() => void retry()} />
    </View>
  );
}
