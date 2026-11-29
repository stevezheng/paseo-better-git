import { Icon } from "@getpaseo/plugin/client/ui";
import type { PluginTheme } from "@getpaseo/plugin";
import { Pressable, Text } from "react-native";

export function GitButton({ colors, label, icon, selected, disabled, onPress }: {
  colors: PluginTheme["colors"];
  label: string;
  icon?: string;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const tint = selected ? colors.accentForeground : colors.foreground;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 8, paddingVertical: 6,
        maxWidth: "100%", borderRadius: 5, opacity: disabled ? 0.45 : 1,
        backgroundColor: selected ? colors.accent : colors.surface1 }}>
      {icon && <Icon name={icon} size={14} color={tint} />}
      <Text numberOfLines={1} style={{ color: tint, flexShrink: 1, fontSize: 12 }}>{label}</Text>
    </Pressable>
  );
}
