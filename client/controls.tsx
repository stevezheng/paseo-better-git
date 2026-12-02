import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import { type RefPill, withAlpha } from "./graph-helpers.ts";

export function GitButton({
  colors,
  label,
  accessibilityLabel,
  icon,
  selected,
  disabled,
  compact,
  subtle,
  onPress,
}: {
  colors: PluginTheme["colors"];
  label?: string;
  accessibilityLabel?: string;
  icon?: string;
  selected?: boolean;
  disabled?: boolean;
  compact?: boolean;
  subtle?: boolean;
  onPress: () => void;
}) {
  const tint = selected ? colors.accentForeground : colors.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={(state) => {
        const hovered = "hovered" in state && Boolean(state.hovered);
        return {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 4,
          paddingHorizontal: compact ? (label ? 7 : 6) : 8,
          paddingVertical: compact ? 4 : 5,
          maxWidth: "100%",
          borderRadius: 5,
          borderWidth: subtle && !selected ? 0 : 1,
          borderColor: selected ? colors.accent : hovered ? colors.border : subtle ? "transparent" : colors.border,
          opacity: disabled ? 0.42 : 1,
          backgroundColor: selected
            ? colors.accent
            : hovered
              ? colors.surface2
              : subtle
                ? "transparent"
                : colors.surface1,
        };
      }}
    >
      {icon && <Icon name={icon} size={compact ? 13 : 14} color={tint} />}
      {label ? (
        <Text numberOfLines={1} style={{ color: tint, flexShrink: 1, fontSize: 12, fontWeight: selected ? "600" : "400" }}>
          {label}
        </Text>
      ) : null}
    </Pressable>
  );
}

/**
 * VS Code Git Graph style inline branch / remote / tag pill placed before the commit subject.
 */
export function RefBadge({
  pill,
  laneTint,
  colors,
  onPress,
}: {
  pill: RefPill;
  laneTint: string;
  colors: PluginTheme["colors"];
  onPress?: () => void;
}) {
  const accent =
    pill.kind === "tag"
      ? colors.statusWarning
      : pill.kind === "detached-head"
        ? colors.accent
        : laneTint;

  const iconName =
    pill.kind === "tag"
      ? "Tag"
      : pill.kind === "remote"
        ? "Cloud"
        : pill.kind === "detached-head"
          ? "Crosshair"
          : "GitBranch";

  const bg = pill.isHead
    ? withAlpha(accent, 0.24)
    : pill.kind === "remote"
      ? withAlpha(accent, 0.1)
      : withAlpha(accent, 0.15);

  const border = pill.isHead
    ? accent
    : pill.kind === "remote"
      ? withAlpha(accent, 0.4)
      : withAlpha(accent, 0.6);

  const content = (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 3,
        paddingHorizontal: 5,
        height: 18,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: border,
        backgroundColor: bg,
        maxWidth: 190,
      }}
    >
      <Icon name={iconName} size={10} color={accent} />
      <Text
        numberOfLines={1}
        style={{
          fontSize: 11,
          lineHeight: 14,
          color: colors.foreground,
          fontWeight: pill.isHead ? "700" : "500",
          flexShrink: 1,
        }}
      >
        {pill.label}
      </Text>
      {pill.remotes.length > 0 && (
        <>
          <View style={{ width: 1, height: 10, backgroundColor: withAlpha(accent, 0.45), marginHorizontal: 1 }} />
          <Text
            numberOfLines={1}
            style={{
              fontSize: 10,
              lineHeight: 13,
              color: colors.foregroundMuted,
              flexShrink: 0,
            }}
          >
            {pill.remotes.join(",")}
          </Text>
        </>
      )}
    </View>
  );

  if (!onPress) return content;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`引用 ${pill.label}`}
      onPress={onPress}
      style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}
    >
      {content}
    </Pressable>
  );
}
