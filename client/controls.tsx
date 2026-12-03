import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Animated, Easing, Platform, Pressable, Text, View, type ViewStyle } from "react-native";
import { type RefPill, withAlpha } from "./graph-helpers.ts";

export function SpinningIcon({
  size,
  color,
  name = "Loader2",
}: {
  size: number;
  color: string;
  name?: string;
}) {
  const rotation = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    rotation.setValue(0);
    const loop = Animated.loop(
      Animated.timing(rotation, {
        toValue: 1,
        duration: 850,
        easing: Easing.linear,
        useNativeDriver: Platform.OS !== "web",
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [rotation]);

  const rotate = rotation.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "360deg"],
  });

  return (
    <Animated.View
      style={{
        width: size,
        height: size,
        alignItems: "center",
        justifyContent: "center",
        transform: [{ rotate }],
      }}
    >
      <Icon name={name} size={size} color={color} />
    </Animated.View>
  );
}

/**
 * Zero-height-shift 2px indeterminate sliding progress bar overlaid on a container edge.
 */
export function IndeterminateProgressBar({
  color,
  visible,
  position = "top",
  height = 2,
}: {
  color: string;
  visible: boolean;
  position?: "top" | "bottom";
  height?: number;
}) {
  const [trackWidth, setTrackWidth] = useState(0);
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible || trackWidth <= 0) return;
    progress.setValue(0);
    const loop = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: 1150,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: Platform.OS !== "web",
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [progress, trackWidth, visible]);

  if (!visible) return null;

  const barWidth = trackWidth > 0 ? Math.max(44, Math.round(trackWidth * 0.38)) : 0;
  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [-barWidth, trackWidth],
  });

  const barFill: ViewStyle =
    Platform.OS === "web"
      ? ({
          backgroundImage: `linear-gradient(90deg, ${withAlpha(color, 0)} 0%, ${withAlpha(color, 0.9)} 45%, ${color} 65%, ${withAlpha(color, 0)} 100%)`,
        } as ViewStyle)
      : { backgroundColor: color };

  return (
    <View
      pointerEvents="none"
      onLayout={(event) => {
        const next = Math.round(event.nativeEvent.layout.width);
        if (next > 0 && next !== trackWidth) setTrackWidth(next);
      }}
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        [position]: 0,
        height,
        backgroundColor: withAlpha(color, 0.16),
        overflow: "hidden",
        zIndex: 2,
      }}
    >
      {barWidth > 0 && (
        <Animated.View
          style={[
            {
              width: barWidth,
              height,
              borderRadius: height,
              transform: [{ translateX }],
            },
            barFill,
          ]}
        />
      )}
    </View>
  );
}

export function GitButton({
  colors,
  label,
  accessibilityLabel,
  icon,
  selected,
  disabled,
  loading,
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
  loading?: boolean;
  compact?: boolean;
  subtle?: boolean;
  onPress: () => void;
}) {
  const isDisabled = Boolean(disabled || loading);
  const tint = selected ? colors.accentForeground : colors.foreground;
  const iconSize = compact ? 13 : 14;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected, disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      onPress={onPress}
      style={(state) => {
        const hovered = !isDisabled && "hovered" in state && Boolean(state.hovered);
        return {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 4,
          paddingHorizontal: compact ? (label ? 7 : 6) : 8,
          paddingVertical: compact ? 4 : 5,
          maxWidth: "100%",
          borderRadius: 5,
          borderWidth: subtle && !selected && !loading ? 0 : 1,
          borderColor: selected
            ? colors.accent
            : loading
              ? withAlpha(colors.accent, 0.55)
              : hovered
                ? colors.border
                : subtle
                  ? "transparent"
                  : colors.border,
          opacity: loading ? 0.95 : disabled ? 0.42 : 1,
          backgroundColor: selected
            ? colors.accent
            : loading
              ? withAlpha(colors.accent, 0.14)
              : hovered
                ? colors.surface2
                : subtle
                  ? "transparent"
                  : colors.surface1,
        };
      }}
    >
      {loading ? (
        <SpinningIcon size={iconSize} color={selected ? colors.accentForeground : colors.accent} />
      ) : icon ? (
        <Icon name={icon} size={iconSize} color={tint} />
      ) : null}
      {label ? (
        <Text numberOfLines={1} style={{ color: tint, flexShrink: 1, fontSize: 12, fontWeight: selected ? "600" : "400" }}>
          {label}
        </Text>
      ) : null}
    </Pressable>
  );
}

export function InlineSection({ colors, title, onClose, children }: {
  colors: PluginTheme["colors"];
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <View style={{ gap: 6, padding: 8, borderWidth: 1, borderColor: colors.border, borderRadius: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <Text accessibilityRole="header" style={{ flex: 1, color: colors.foreground, fontSize: 12, fontWeight: "600" }}>
          {title}
        </Text>
        <GitButton colors={colors} compact subtle icon="X" accessibilityLabel={`收起${title}`} onPress={onClose} />
      </View>
      {children}
    </View>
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
