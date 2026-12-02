import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import {
  gitActionModelControls, type GitActionModel, type SpeedControl, type SpeedOption, type ThinkingOption,
} from "../shared/git-actions.ts";
import { GitButton } from "./controls.tsx";
import { withAlpha } from "./graph-helpers.ts";

type Colors = PluginTheme["colors"];

export type ModelSelection = {
  model: string;
  name?: string;
  thinkingOptionId?: string;
  speed?: SpeedOption;
};

const thinkingFallbackLabels: Record<string, string> = {
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
  ultra: "Ultra",
};

const speedFallbackLabels: Record<string, string> = {
  default: "Normal",
  flex: "Flex",
  priority: "Fast",
};

export function shortModelName(modelId: string) {
  const slash = modelId.indexOf("/");
  return slash >= 0 ? modelId.slice(slash + 1) : modelId;
}

export function formatThinkingLabel(
  thinkingOptionId: string | undefined,
  options?: readonly ThinkingOption[],
): string | undefined {
  if (!thinkingOptionId) return undefined;
  return options?.find((option) => option.id === thinkingOptionId)?.label
    ?? thinkingFallbackLabels[thinkingOptionId]
    ?? thinkingOptionId;
}

export function formatSpeedLabel(
  speed: SpeedOption | undefined,
  control?: SpeedControl | null,
  includeDefault = false,
): string | undefined {
  if (!speed) return undefined;
  if (speed.key === "service_tier") {
    if (!includeDefault && speed.value === "default") return undefined;
    if (control?.type === "select") {
      const matched = control.choices.find((choice) => choice.value === speed.value);
      if (matched) return matched.label;
    }
    return speedFallbackLabels[speed.value] ?? speed.value;
  }
  if (speed.value) return "Fast";
  return includeDefault ? "标准" : undefined;
}

export function formatModelSummary(
  modelName: string,
  thinkingLabel?: string,
  speedLabel?: string,
): string {
  if (!modelName) return "";
  return [modelName, thinkingLabel, speedLabel].filter(Boolean).join(" · ");
}

function modelProvider(modelId: string, matched?: GitActionModel) {
  if (matched?.provider) return matched.provider;
  const slash = modelId.indexOf("/");
  return slash >= 0 ? modelId.slice(0, slash) : "";
}

export function ModelPickerModal({
  open,
  hostId,
  workspaceId,
  colors,
  models,
  modelsLoading,
  modelsError,
  onRetryModels,
  current,
  confirmLabel,
  onClose,
  onConfirm,
}: {
  open: boolean;
  hostId: string;
  workspaceId: string;
  colors: Colors;
  models: GitActionModel[] | undefined;
  modelsLoading: boolean;
  modelsError: Error | null;
  onRetryModels: () => void;
  current: ModelSelection;
  confirmLabel: string;
  onClose: () => void;
  onConfirm: (selection: ModelSelection) => void;
}) {
  const readModelControls = useRpc(gitActionModelControls);
  const [draftModel, setDraftModel] = useState(current.model);
  const [draftName, setDraftName] = useState(current.name);
  const [draftThinking, setDraftThinking] = useState(current.thinkingOptionId);
  const [draftSpeed, setDraftSpeed] = useState<SpeedOption | undefined>(current.speed);

  useEffect(() => {
    if (!open) return;
    setDraftModel(current.model);
    setDraftName(current.name);
    setDraftThinking(current.thinkingOptionId);
    setDraftSpeed(current.speed);
  }, [open]);

  const draftEntry = models?.find((entry) => entry.id === draftModel);
  const controlsQuery = useQuery({
    queryKey: ["better-git", hostId, workspaceId, "action-model-controls", draftModel],
    queryFn: () => readModelControls({ workspaceId, model: draftModel }),
    enabled: open && Boolean(draftModel),
    staleTime: 60_000,
    retry: false,
  });

  const effectiveThinking = (() => {
    if (!draftModel) return undefined;
    if (!draftEntry) return draftThinking;
    if (!draftEntry.thinkingOptions.length) return undefined;
    if (draftThinking && draftEntry.thinkingOptions.some((option) => option.id === draftThinking)) {
      return draftThinking;
    }
    return draftEntry.defaultThinkingOptionId ?? draftEntry.thinkingOptions[0]?.id;
  })();

  const speedControl = controlsQuery.data?.speedControl ?? null;
  const defaultSpeed = controlsQuery.data?.defaultSpeed ?? null;
  const effectiveSpeed: SpeedOption | undefined = (() => {
    if (!draftModel) return undefined;
    if (!controlsQuery.isSuccess) return draftSpeed;
    if (!speedControl) return undefined;
    if (speedControl.type === "select") {
      if (draftSpeed?.key === "service_tier" && speedControl.choices.some((choice) => choice.value === draftSpeed.value)) {
        return draftSpeed;
      }
      return defaultSpeed ?? { key: "service_tier", value: speedControl.choices[0].value };
    }
    if (draftSpeed?.key === "fast_mode") return draftSpeed;
    return defaultSpeed ?? { key: "fast_mode", value: speedControl.defaultValue ?? false };
  })();

  const handlePickModel = (entry: GitActionModel) => {
    const prevProvider = modelProvider(draftModel, draftEntry);
    setDraftModel(entry.id);
    setDraftName(entry.name);
    if (!entry.thinkingOptions.length) {
      setDraftThinking(undefined);
    } else if (!draftThinking || !entry.thinkingOptions.some((option) => option.id === draftThinking)) {
      setDraftThinking(entry.defaultThinkingOptionId ?? entry.thinkingOptions[0]?.id);
    }
    if (prevProvider && prevProvider !== entry.provider) {
      setDraftSpeed(undefined);
    }
  };

  const handleConfirm = () => {
    if (!draftModel) return;
    onConfirm({
      model: draftModel,
      name: draftEntry?.name ?? draftName,
      thinkingOptionId: effectiveThinking,
      speed: effectiveSpeed,
    });
  };

  const displayName = draftEntry?.name || draftName || (draftModel ? shortModelName(draftModel) : "");
  const displayProvider = modelProvider(draftModel, draftEntry);
  const thinkingLabel = formatThinkingLabel(effectiveThinking, draftEntry?.thinkingOptions);
  const speedLabel = formatSpeedLabel(effectiveSpeed, speedControl, true);
  const hasThinkingOptions = Boolean(draftEntry?.thinkingOptions.length);
  const labelStyle = { color: colors.foregroundMuted, fontSize: 12 };
  const sectionLabelStyle = { color: colors.foregroundMuted, fontSize: 11.5 };

  return (
    <Modal title="选择 AI 模型" open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <Modal.Content>
        <View style={{ gap: 10 }}>
          {draftModel ? (
            <View
              style={{
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: 6,
                backgroundColor: colors.surface1,
                padding: 10,
                gap: 8,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 4 }}>
                <Text style={{ color: colors.foreground, fontSize: 12.5, fontWeight: "600" }}>
                  当前：{displayName}
                  {displayProvider ? <Text style={{ color: colors.foregroundMuted, fontWeight: "400" }}> · {displayProvider}</Text> : null}
                </Text>
                {(thinkingLabel || speedLabel) && (
                  <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }}>
                    {[thinkingLabel, speedLabel].filter(Boolean).join(" · ")}
                  </Text>
                )}
              </View>

              {hasThinkingOptions && draftEntry && (
                <View style={{ gap: 5 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    <Icon name="Gauge" size={12} color={colors.foregroundMuted} />
                    <Text style={sectionLabelStyle}>推理强度</Text>
                  </View>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
                    {draftEntry.thinkingOptions.map((option) => (
                      <GitButton
                        key={option.id}
                        colors={colors}
                        compact
                        label={option.label}
                        selected={option.id === effectiveThinking}
                        onPress={() => setDraftThinking(option.id)}
                      />
                    ))}
                  </View>
                </View>
              )}

              {controlsQuery.isFetching ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <Icon name="Zap" size={12} color={colors.foregroundMuted} />
                  <Text style={sectionLabelStyle}>速度 · 读取中…</Text>
                </View>
              ) : speedControl?.type === "select" ? (
                <View style={{ gap: 5 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    <Icon name="Zap" size={12} color={colors.foregroundMuted} />
                    <Text style={sectionLabelStyle}>速度</Text>
                  </View>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
                    {speedControl.choices.map((choice) => (
                      <GitButton
                        key={choice.value}
                        colors={colors}
                        compact
                        label={choice.label}
                        selected={effectiveSpeed?.key === "service_tier" && effectiveSpeed.value === choice.value}
                        onPress={() => setDraftSpeed({ key: "service_tier", value: choice.value })}
                      />
                    ))}
                  </View>
                </View>
              ) : speedControl?.type === "toggle" ? (
                <View style={{ gap: 5 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    <Icon name="Zap" size={12} color={colors.foregroundMuted} />
                    <Text style={sectionLabelStyle}>速度</Text>
                  </View>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
                    <GitButton
                      colors={colors}
                      compact
                      label="标准"
                      selected={effectiveSpeed?.key === "fast_mode" && !effectiveSpeed.value}
                      onPress={() => setDraftSpeed({ key: "fast_mode", value: false })}
                    />
                    <GitButton
                      colors={colors}
                      compact
                      label="Fast"
                      selected={effectiveSpeed?.key === "fast_mode" && effectiveSpeed.value}
                      onPress={() => setDraftSpeed({ key: "fast_mode", value: true })}
                    />
                  </View>
                </View>
              ) : controlsQuery.isSuccess ? (
                <Text style={{ color: withAlpha(colors.foregroundMuted, 0.85), fontSize: 11 }}>
                  {hasThinkingOptions ? "速度：当前模型无独立速度选项" : "当前模型无额外的推理强度或速度选项"}
                </Text>
              ) : null}
            </View>
          ) : (
            <Text style={labelStyle}>请从下方选择一个模型，再调整推理强度与速度。</Text>
          )}

          {modelsLoading && <Text style={labelStyle}>正在读取此主机的模型…</Text>}
          {modelsError && <GitButton colors={colors} label="读取模型失败，重试" onPress={onRetryModels} />}
          {models?.length === 0 && <Text style={labelStyle}>当前主机没有可用模型。</Text>}

          {models && models.length > 0 && (
            <ScrollView style={{ maxHeight: 280 }} contentContainerStyle={{ gap: 6 }}>
              {models.map((entry) => (
                <GitButton
                  key={entry.id}
                  colors={colors}
                  label={`${entry.name} · ${entry.provider}`}
                  selected={entry.id === draftModel}
                  onPress={() => handlePickModel(entry)}
                />
              ))}
            </ScrollView>
          )}

          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <GitButton colors={colors} label="取消" onPress={onClose} />
            <View style={{ flex: 1 }}>
              <GitButton
                colors={colors}
                icon="Check"
                selected={Boolean(draftModel)}
                label={confirmLabel}
                disabled={!draftModel}
                onPress={handleConfirm}
              />
            </View>
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}
