import type { PluginTheme } from "@getpaseo/plugin";
import { copyText, Icon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { actionErrorTitle, formatRpcErrorMessage, GitActionError, summarizeActionError } from "./action-error.ts";
import { GitButton } from "./controls.tsx";
import { withAlpha } from "./graph-helpers.ts";

type Colors = PluginTheme["colors"];

export function ActionErrorCard({
  colors,
  error,
  actionKind,
  busy,
  onClose,
  onRetryNoVerify,
}: {
  colors: Colors;
  error: Error;
  actionKind?: string;
  busy?: boolean;
  onClose: () => void;
  onRetryNoVerify?: () => void;
}) {
  const toast = useToast();
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const meta = error instanceof GitActionError
    ? { canRetryNoVerify: error.canRetryNoVerify, timedOut: error.timedOut }
    : {};
  const title = actionErrorTitle(actionKind, meta);
  const errorMessage = useMemo(() => formatRpcErrorMessage(error), [error]);
  const summary = useMemo(() => summarizeActionError(errorMessage), [errorMessage]);

  useEffect(() => {
    setExpanded(false);
    setCopied(false);
  }, [error]);

  const handleCopy = () => {
    void copyText(errorMessage)
      .then(() => {
        setCopied(true);
        toast.show("已复制错误信息", { variant: "success", durationMs: 1800 });
        setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => toast.error("复制失败"));
  };

  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={{
        gap: 6,
        padding: 8,
        borderWidth: 1,
        borderColor: withAlpha(colors.statusDanger, 0.45),
        borderRadius: 6,
        backgroundColor: withAlpha(colors.statusDanger, 0.08),
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 5 }}>
          <Icon name="AlertCircle" size={13} color={colors.statusDanger} />
          <Text numberOfLines={1} style={{ flex: 1, color: colors.statusDanger, fontSize: 12, fontWeight: "600" }}>
            {title}
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
          <GitButton
            colors={colors}
            compact
            subtle
            icon={copied ? "Check" : "Copy"}
            accessibilityLabel="复制错误信息"
            onPress={handleCopy}
          />
          <GitButton
            colors={colors}
            compact
            subtle
            icon="X"
            accessibilityLabel="关闭错误提示"
            onPress={onClose}
          />
        </View>
      </View>

      {summary.headline && (
        <Text selectable style={{ color: colors.statusDanger, fontSize: 12, fontWeight: "600" }}>
          {summary.headline}
        </Text>
      )}

      {summary.isLong ? (
        <View
          style={{
            borderWidth: 1,
            borderColor: withAlpha(colors.border, 0.8),
            borderRadius: 5,
            backgroundColor: colors.surface0,
            paddingHorizontal: 7,
            paddingVertical: 6,
          }}
        >
          {!expanded && (
            <Text style={{ color: colors.foregroundMuted, fontSize: 10.5, marginBottom: 3 }}>
              末尾输出摘要
            </Text>
          )}
          <ScrollView nestedScrollEnabled style={{ flexGrow: 0, maxHeight: expanded ? 240 : 120 }}>
            <Text
              selectable
              style={{
                color: colors.foreground,
                fontFamily: "monospace",
                fontSize: 11.5,
                lineHeight: 16,
              }}
            >
              {expanded ? summary.full : summary.preview}
            </Text>
          </ScrollView>
        </View>
      ) : (
        <Text selectable style={{ color: colors.foreground, fontSize: 12, lineHeight: 17 }}>
          {summary.preview}
        </Text>
      )}

      {(summary.isLong || onRetryNoVerify) && (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
          {summary.isLong ? (
            <GitButton
              colors={colors}
              compact
              subtle
              icon={expanded ? "ChevronUp" : "ChevronDown"}
              label={expanded ? "收起日志" : summary.totalLines > 1 ? `展开完整日志（${summary.totalLines} 行）` : "展开完整日志"}
              onPress={() => setExpanded((current) => !current)}
            />
          ) : <View />}
          {onRetryNoVerify && (
            <GitButton
              colors={colors}
              compact
              icon="FastForward"
              label="跳过 Hook 重试"
              accessibilityLabel="使用 --no-verify 跳过 Git Hook 重试提交"
              disabled={busy}
              onPress={onRetryNoVerify}
            />
          )}
        </View>
      )}
    </View>
  );
}
