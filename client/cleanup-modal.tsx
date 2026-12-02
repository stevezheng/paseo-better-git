import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Modal, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { CleanupReport, CleanupSuggestion } from "../shared/git-actions.ts";
import { GitButton } from "./controls.tsx";
import { withAlpha } from "./graph-helpers.ts";

type Colors = PluginTheme["colors"];
type ActionMode = CleanupSuggestion["suggestedAction"];

const categoryLabels: Record<CleanupSuggestion["category"], string> = {
  secret: "敏感配置",
  artifact: "构建/缓存",
  temp: "临时文件",
  local: "本地环境",
  unrelated: "疑似无关",
};

function isActionable(item: CleanupSuggestion) {
  return item.staged || item.untracked;
}

function defaultMode(item: CleanupSuggestion): ActionMode {
  if (!item.untracked) return "unstage";
  if (!item.staged) return "gitignore";
  return item.suggestedAction;
}

export function CleanupModal({
  colors,
  report,
  busy,
  onClose,
  onApply,
}: {
  colors: Colors;
  report: CleanupReport | undefined;
  busy: boolean;
  onClose: () => void;
  onApply: (payload: { unstagePaths: string[]; ignorePatterns: string[] }) => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [modes, setModes] = useState<Record<string, ActionMode>>({});

  useEffect(() => {
    if (!report) return;
    const nextSelected = new Set<string>();
    const nextModes: Record<string, ActionMode> = {};
    for (const item of report.suggestions) {
      nextModes[item.path] = defaultMode(item);
      if (item.confidence === "high" && isActionable(item)) {
        nextSelected.add(item.path);
      }
    }
    setSelected(nextSelected);
    setModes(nextModes);
  }, [report]);

  const actionableItems = useMemo(
    () => (report?.suggestions ?? []).filter(isActionable),
    [report],
  );

  const plan = useMemo(() => {
    const unstagePaths: string[] = [];
    const ignorePatterns = new Set<string>();
    for (const item of report?.suggestions ?? []) {
      if (!selected.has(item.path) || !isActionable(item)) continue;
      const mode = modes[item.path] ?? defaultMode(item);
      if (item.staged) unstagePaths.push(item.path);
      if (mode === "gitignore" && item.untracked) {
        ignorePatterns.add(item.pattern ?? item.path);
      }
    }
    return { unstagePaths, ignorePatterns: [...ignorePatterns] };
  }, [modes, report, selected]);

  const toggleItem = (path: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const setMode = (path: string, mode: ActionMode) => {
    setModes((prev) => ({ ...prev, [path]: mode }));
    setSelected((prev) => {
      if (prev.has(path)) return prev;
      const next = new Set(prev);
      next.add(path);
      return next;
    });
  };

  const applySummaryParts: string[] = [];
  if (plan.unstagePaths.length) applySummaryParts.push(`取消暂存 ${plan.unstagePaths.length} 项`);
  if (plan.ignorePatterns.length) applySummaryParts.push(`忽略 ${plan.ignorePatterns.length} 条`);
  const applyLabel = applySummaryParts.length ? `应用清理（${applySummaryParts.join(" · ")}）` : "应用清理";

  return (
    <Modal title="无需提交建议" open={Boolean(report)} onOpenChange={(open) => !open && onClose()}>
      <Modal.Content>
        {report && (
          <View style={{ gap: 10 }}>
            <Text style={{ color: colors.foreground, fontSize: 12.5 }}>{report.summary}</Text>
            {report.suggestions.length === 0 ? (
              <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>当前未发现需要排除或忽略的文件。</Text>
            ) : (
              <>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
                  <View style={{ flexDirection: "row", gap: 4 }}>
                    <GitButton
                      colors={colors}
                      compact
                      label="全选"
                      onPress={() => setSelected(new Set(actionableItems.map((item) => item.path)))}
                    />
                    <GitButton
                      colors={colors}
                      compact
                      label="仅高置信"
                      onPress={() =>
                        setSelected(new Set(actionableItems.filter((item) => item.confidence === "high").map((item) => item.path)))
                      }
                    />
                    <GitButton colors={colors} compact label="清空" onPress={() => setSelected(new Set())} />
                  </View>
                  <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>
                    已选 {selected.size} / {actionableItems.length}
                  </Text>
                </View>

                <ScrollView style={{ maxHeight: 320 }} contentContainerStyle={{ gap: 6 }}>
                  {report.suggestions.map((item) => {
                    const actionable = isActionable(item);
                    const checked = selected.has(item.path);
                    const mode = modes[item.path] ?? defaultMode(item);
                    const canSwitchMode = item.staged && item.untracked;
                    const badgeColor =
                      item.category === "secret"
                        ? colors.statusDanger
                        : item.confidence === "high"
                          ? colors.statusWarning
                          : colors.foregroundMuted;

                    return (
                      <View
                        key={item.path}
                        style={{
                          borderWidth: 1,
                          borderColor: checked ? withAlpha(colors.accent, 0.55) : colors.border,
                          backgroundColor: checked ? withAlpha(colors.accent, 0.08) : colors.surface1,
                          borderRadius: 6,
                          padding: 8,
                          gap: 5,
                        }}
                      >
                        <Pressable
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked, disabled: !actionable }}
                          disabled={!actionable}
                          onPress={() => toggleItem(item.path)}
                          style={{ flexDirection: "row", alignItems: "flex-start", gap: 7 }}
                        >
                          <View style={{ paddingTop: 1 }}>
                            <Icon
                              name={!actionable ? "Info" : checked ? "SquareCheck" : "Square"}
                              size={15}
                              color={!actionable ? colors.foregroundMuted : checked ? colors.accent : colors.foregroundMuted}
                            />
                          </View>
                          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                              <Text
                                style={{
                                  color: colors.foreground,
                                  fontSize: 12,
                                  fontFamily: "monospace",
                                  flexShrink: 1,
                                }}
                              >
                                {item.path}
                              </Text>
                              <View
                                style={{
                                  paddingHorizontal: 5,
                                  paddingVertical: 1,
                                  borderRadius: 4,
                                  backgroundColor: withAlpha(badgeColor, 0.16),
                                }}
                              >
                                <Text style={{ color: badgeColor, fontSize: 10.5 }}>
                                  {categoryLabels[item.category]}
                                </Text>
                              </View>
                            </View>
                            <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>
                              {item.reason}
                            </Text>
                          </View>
                        </Pressable>

                        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6, paddingLeft: 22 }}>
                          {canSwitchMode ? (
                            <View style={{ flexDirection: "row", gap: 4 }}>
                              <GitButton
                                colors={colors}
                                compact
                                label="加入 .gitignore"
                                selected={mode === "gitignore"}
                                onPress={() => setMode(item.path, "gitignore")}
                              />
                              <GitButton
                                colors={colors}
                                compact
                                label="仅取消暂存"
                                selected={mode === "unstage"}
                                onPress={() => setMode(item.path, "unstage")}
                              />
                            </View>
                          ) : (
                            <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>
                              {!actionable
                                ? "未暂存的已跟踪文件 · 仅作提示"
                                : item.untracked
                                  ? "将写入 .gitignore"
                                  : "已跟踪文件 · 将取消暂存"}
                            </Text>
                          )}
                          {mode === "gitignore" && item.untracked && (
                            <Text style={{ color: colors.foregroundMuted, fontSize: 11, fontFamily: "monospace" }}>
                              规则: {item.pattern ?? item.path}
                            </Text>
                          )}
                        </View>
                      </View>
                    );
                  })}
                </ScrollView>

                <GitButton
                  colors={colors}
                  icon="Check"
                  selected={plan.unstagePaths.length > 0 || plan.ignorePatterns.length > 0}
                  loading={busy}
                  label={busy ? "应用中…" : applyLabel}
                  disabled={busy || (!plan.unstagePaths.length && !plan.ignorePatterns.length)}
                  onPress={() => onApply(plan)}
                />
              </>
            )}
          </View>
        )}
      </Modal.Content>
    </Modal>
  );
}
