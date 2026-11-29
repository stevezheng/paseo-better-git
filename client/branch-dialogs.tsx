import type { PluginTheme } from "@getpaseo/plugin";
import { Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { checkoutBlockedByChanges, checkoutBlockedByWorktree } from "../shared/branch-actions.ts";
import type { GitRef, GitSnapshot } from "../shared/git.ts";
import { GitButton } from "./controls.tsx";

type DialogProps = {
  colors: PluginTheme["colors"];
  busy: boolean;
  error?: string;
  close: () => void;
};

export function BranchPicker({ colors, busy, error, close, open, snapshot, isolated, preview, onPreview, onSwitch }: DialogProps & {
  open: boolean;
  snapshot: GitSnapshot | null | undefined;
  isolated: boolean;
  preview: string | null;
  onPreview: (ref: GitRef) => void;
  onSwitch: (ref: GitRef) => void;
}) {
  const block = isolated || snapshot?.mainCheckout === false ? checkoutBlockedByWorktree
    : snapshot && (snapshot.changed || snapshot.untracked) ? checkoutBlockedByChanges : null;
  return (
    <Modal open={open} title="分支" onOpenChange={(shown) => !shown && close()}>
      <Modal.Content>
        <View style={{ gap: 8 }}>
          {block && <Text style={{ color: colors.foregroundMuted }}>{block}</Text>}
          {error && <Text accessibilityRole="alert" style={{ color: colors.statusDanger }}>{error}</Text>}
          {(snapshot?.refs ?? []).filter((ref) => ref.kind !== "tag").map((ref) => {
            const current = ref.kind === "branch" && ref.label === snapshot?.branch;
            return (
              <View key={ref.name} style={{ gap: 4 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <GitButton colors={colors} label={current ? `${ref.label}（当前）` : ref.label}
                      accessibilityLabel={`预览 ${ref.label}`} selected={preview === ref.name}
                      onPress={() => onPreview(ref)} />
                  </View>
                  {ref.kind === "branch" && !current && (
                    <GitButton colors={colors} label="切换" accessibilityLabel={`切换到 ${ref.label}`}
                      disabled={busy || Boolean(block || ref.checkedOutAt)} onPress={() => onSwitch(ref)} />
                  )}
                </View>
                {ref.kind === "branch" && ref.checkedOutAt && (
                  <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                    已被检出，请使用对应工作区 · {ref.checkedOutAt}
                  </Text>
                )}
              </View>
            );
          })}
        </View>
      </Modal.Content>
    </Modal>
  );
}

export function CreateBranchDialog({ colors, busy, error, close, draft, onRename, onSubmit }: DialogProps & {
  draft: { oid: string; name: string } | null;
  onRename: (name: string) => void;
  onSubmit: (name: string, oid: string) => void;
}) {
  const name = draft?.name.trim();
  const submit = () => {
    if (draft && name && !busy) onSubmit(name, draft.oid);
  };
  return (
    <Modal title="新建分支" open={draft !== null} onOpenChange={(shown) => !shown && close()}>
      <Modal.Content>
        {draft && (
          <View style={{ gap: 10 }}>
            <Text selectable style={{ color: colors.foregroundMuted }}>起始提交 {draft.oid.slice(0, 12)}</Text>
            <TextInput value={draft.name} onChangeText={onRename} onSubmitEditing={submit} editable={!busy}
              accessibilityLabel="新分支名称" placeholder="分支名称" placeholderTextColor={colors.foregroundMuted}
              autoCapitalize="none" autoCorrect={false}
              style={{ padding: 8, borderRadius: 5, borderWidth: 1, borderColor: colors.border, color: colors.foreground }} />
            {error && <Text accessibilityRole="alert" style={{ color: colors.statusDanger }}>{error}</Text>}
            <GitButton colors={colors} label={busy ? "创建中…" : "创建分支"} disabled={busy || !name} onPress={submit} />
          </View>
        )}
      </Modal.Content>
    </Modal>
  );
}
