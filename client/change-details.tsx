import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { changeSummary, filePatch, type ChangedFile, type Revisions } from "../shared/diff.ts";
import { GitButton } from "./controls.tsx";
import { DiffViewport } from "./diff-viewport.tsx";

type ChangeProps = {
  workspaceId: string;
  revisions: Revisions;
  colors: PluginTheme["colors"];
};

const statusLabels: Record<string, string> = {
  A: "新增", M: "修改", D: "删除", R: "重命名", C: "复制", T: "类型变更",
};

export function ChangeDetails({ workspaceId, revisions, colors, onFileHistory }: ChangeProps & {
  onFileHistory: (path: string) => void;
}) {
  const read = useRpc(changeSummary);
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [menuPath, setMenuPath] = useState<string | null>(null);
  const overview = useQuery({
    queryKey: ["better-git", "changes", workspaceId, revisions],
    queryFn: () => read({ workspaceId, ...revisions }),
    staleTime: Infinity,
    retry: false,
  });
  if (overview.isPending) return <ActivityIndicator color={colors.accent} />;
  if (overview.isError) return <QueryError colors={colors} error={overview.error} retry={overview.refetch} />;
  const { files, parents, message } = overview.data;
  return (
    <View style={{ gap: 8 }}>
      {message !== null && <Text selectable style={{ color: colors.foreground }}>{message || "（无提交说明）"}</Text>}
      {parents.length > 0 && <Text selectable style={{ color: colors.foregroundMuted, fontSize: 11 }}>
        父提交 {parents.map((parent) => parent.slice(0, 8)).join(" · ")}
      </Text>}
      {files.length === 0 && <Text style={{ color: colors.foregroundMuted }}>没有文件变更</Text>}
      {files.map((file) => {
        const open = file.path === openPath;
        const status = file.status[0];
        return (
          <View key={file.path} style={{ borderTopWidth: 1, borderColor: colors.border }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
                onPress={() => setOpenPath(open ? null : file.path)}
                style={{ flex: 1, paddingVertical: 8, flexDirection: "row", gap: 8 }}>
                <Text style={{ color: status === "A" ? colors.statusSuccess : status === "D" ? colors.statusDanger : colors.accent }}>
                  {statusLabels[status] ?? status}
                </Text>
                <Text style={{ color: colors.foreground, flex: 1 }}>
                  {file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}
                </Text>
              </Pressable>
              <GitButton colors={colors} label="⋯" accessibilityLabel={`${file.path} 的文件操作`}
                selected={menuPath === file.path} onPress={() => setMenuPath(menuPath === file.path ? null : file.path)} />
            </View>
            {menuPath === file.path && (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingBottom: 8 }}>
                <GitButton colors={colors} label="查找此文件的历史" onPress={() => {
                  setMenuPath(null);
                  onFileHistory(file.path);
                }} />
                {file.previousPath && <GitButton colors={colors} label="查找原路径的历史" onPress={() => {
                  setMenuPath(null);
                  onFileHistory(file.previousPath!);
                }} />}
              </View>
            )}
            {open && <Patch workspaceId={workspaceId} revisions={revisions} colors={colors} file={file} />}
          </View>
        );
      })}
    </View>
  );
}

function Patch({ workspaceId, revisions, colors, file }: ChangeProps & { file: ChangedFile }) {
  const read = useRpc(filePatch);
  const patch = useQuery({
    queryKey: ["better-git", "patch", workspaceId, revisions, file],
    queryFn: () => read({ workspaceId, ...revisions, file }),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  const lines = useMemo(() => (patch.data?.text || "无逐行差异").split("\n"), [patch.data?.text]);
  if (patch.isPending) return <ActivityIndicator color={colors.accent} />;
  if (patch.isError) return <QueryError colors={colors} error={patch.error} retry={patch.refetch} />;
  const { text, truncated } = patch.data;
  return (
    <View style={{ padding: 8, backgroundColor: colors.surface0, gap: 6 }}>
      <DiffViewport key={file.path} count={lines.length} text={text}>
        {index => {
          const line = lines[index];
          return (
            <Text selectable style={{ fontFamily: "monospace", fontSize: 12,
              color: line.startsWith("+") ? colors.statusSuccess :
                line.startsWith("-") ? colors.statusDanger :
                line.startsWith("@@") ? colors.accent : colors.foreground,
            }}>{line}</Text>
          );
        }}
      </DiffViewport>
      {truncated && <Text style={{ color: colors.foregroundMuted }}>Diff 较长，已截断显示。</Text>}
    </View>
  );
}

function QueryError({ colors, error, retry }: {
  colors: PluginTheme["colors"];
  error: Error;
  retry: () => unknown;
}) {
  return (
    <View style={{ gap: 6 }}>
      <Text accessibilityRole="alert" style={{ color: colors.statusDanger }}>{error.message}</Text>
      <GitButton colors={colors} label="重试" onPress={() => void retry()} />
    </View>
  );
}
