import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { oidSchema } from "./git.ts";

const workspaceId = z.string().min(1);
const filePath = z.string().min(1).max(4096).refine((path) =>
  !path.includes("\0") && !path.startsWith("/") &&
  path.split("/").every((part) => part && part !== "." && part !== ".." && part.toLowerCase() !== ".git"));
const modelId = z.string().min(1).max(512);
const thinkingOptionId = z.string().min(1).max(64);
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const syncKind = z.enum(["pull", "push"]);

export const thinkingOptionSchema = z.object({
  id: thinkingOptionId,
  label: z.string(),
  isDefault: z.boolean().optional(),
});
export type ThinkingOption = z.infer<typeof thinkingOptionSchema>;

export const speedControlSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("select"),
    key: z.literal("service_tier"),
    label: z.string(),
    defaultValue: z.string().optional(),
    choices: z.array(z.object({
      value: z.string(),
      label: z.string(),
    })),
  }),
  z.object({
    type: z.literal("toggle"),
    key: z.literal("fast_mode"),
    label: z.string(),
    defaultValue: z.boolean().optional(),
  }),
]);
export type SpeedControl = z.infer<typeof speedControlSchema>;

export const speedOptionSchema = z.discriminatedUnion("key", [
  z.object({ key: z.literal("service_tier"), value: z.string().min(1).max(64) }),
  z.object({ key: z.literal("fast_mode"), value: z.boolean() }),
]);
export type SpeedOption = z.infer<typeof speedOptionSchema>;

export const hostModelPreferenceSchema = z.object({
  model: modelId,
  thinkingOptionId: thinkingOptionId.optional(),
  speed: speedOptionSchema.optional(),
});
export type HostModelPreference = z.infer<typeof hostModelPreferenceSchema>;

export const gitActionModelSchema = z.object({
  id: modelId,
  name: z.string(),
  provider: z.string(),
  thinkingOptions: z.array(thinkingOptionSchema).default([]),
  defaultThinkingOptionId: thinkingOptionId.nullable().optional(),
});
export type GitActionModel = z.infer<typeof gitActionModelSchema>;
export const ignorePatternSchema = z.string().trim().min(1).max(512).refine((value) =>
  !value.includes("\0") && !value.includes("\n") && !value.includes("\r") &&
  !value.startsWith("#") && !value.startsWith("!") &&
  !/^(?:\*{1,2}|\/\*+|\.{1,2}|\/?\.git(?:\/|ignore)?)$/.test(value));

export const cleanupActionSchema = z.enum(["unstage", "gitignore"]);
export const cleanupCategorySchema = z.enum(["secret", "artifact", "temp", "local", "unrelated"]);
export const cleanupConfidenceSchema = z.enum(["high", "medium"]);

export const cleanupSuggestionSchema = z.object({
  path: filePath,
  pattern: ignorePatternSchema.optional(),
  category: cleanupCategorySchema,
  confidence: cleanupConfidenceSchema,
  reason: z.string().min(1).max(200),
  suggestedAction: cleanupActionSchema,
  source: z.enum(["rule", "ai"]),
  staged: z.boolean(),
  untracked: z.boolean(),
});
export type CleanupSuggestion = z.infer<typeof cleanupSuggestionSchema>;

export const cleanupReportSchema = z.object({
  summary: z.string(),
  suggestions: z.array(cleanupSuggestionSchema),
});
export type CleanupReport = z.infer<typeof cleanupReportSchema>;

export const syncPlanSchema = z.object({
  kind: syncKind,
  branch: z.string(),
  head: oidSchema,
  remote: z.string(),
  ref: z.string(),
  tip: oidSchema.nullable(),
  firstPush: z.boolean(),
  ahead: z.number().int().nonnegative(),
  behind: z.number().int().nonnegative(),
});
export type SyncPlan = z.infer<typeof syncPlanSchema>;

const fileSchema = z.object({
  path: z.string(),
  staged: z.string().nullable(),
  unstaged: z.string().nullable(),
  conflict: z.boolean(),
});

export const gitActionsState = defineRpc({
  name: "git.actions-state",
  input: z.object({ workspaceId }),
  output: z.object({
    branch: z.string().nullable(),
    revision,
    files: z.array(fileSchema),
    remotes: z.array(z.string()),
    upstream: z.string().nullable(),
    busyGit: z.boolean(),
    hasCommitHooks: z.boolean().default(false),
    merge: syncPlanSchema.nullable(),
  }),
});

export const gitActionPatch = defineRpc({
  name: "git.action-patch",
  input: z.object({ workspaceId, path: filePath, kind: z.enum(["staged", "unstaged", "conflict"]) }),
  output: z.object({ text: z.string(), truncated: z.boolean() }),
});

export const actionModelSettings = defineSettings({
  id: "git-action-model",
  scope: "device",
  version: 2,
  schema: z.object({ hosts: z.record(z.string(), hostModelPreferenceSchema).default({}) }),
  migrate: (values, fromVersion) => {
    if (fromVersion < 2 && values && typeof values === "object" && "hosts" in values) {
      const rawHosts = (values as { hosts?: unknown }).hosts;
      if (rawHosts && typeof rawHosts === "object") {
        const hosts: Record<string, HostModelPreference> = {};
        for (const [hostId, entry] of Object.entries(rawHosts as Record<string, unknown>)) {
          if (typeof entry === "string" && entry.length > 0) {
            hosts[hostId] = { model: entry };
          } else if (entry && typeof entry === "object") {
            const parsed = hostModelPreferenceSchema.safeParse(entry);
            if (parsed.success) hosts[hostId] = parsed.data;
          }
        }
        return { hosts };
      }
    }
    return { hosts: {} };
  },
});

export const gitActionModels = defineRpc({
  name: "git.action-models",
  input: z.object({ workspaceId }),
  output: z.array(gitActionModelSchema),
});

export const gitActionModelControls = defineRpc({
  name: "git.action-model-controls",
  input: z.object({ workspaceId, model: modelId }),
  output: z.object({
    speedControl: speedControlSchema.nullable(),
    defaultSpeed: speedOptionSchema.nullable(),
  }),
});

const modelRunFields = {
  model: modelId,
  thinkingOptionId: thinkingOptionId.optional(),
  speed: speedOptionSchema.optional(),
};

export const gitActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("stage"), path: filePath, revision }),
  z.object({ kind: z.literal("unstage"), path: filePath, revision }),
  z.object({ kind: z.literal("stage-paths"), paths: z.array(filePath).min(1).max(2000), revision }),
  z.object({ kind: z.literal("unstage-paths"), paths: z.array(filePath).min(1).max(2000), revision }),
  z.object({ kind: z.literal("stage-all"), revision }),
  z.object({ kind: z.literal("unstage-all"), revision }),
  z.object({ kind: z.literal("analyze-cleanup"), revision, ...modelRunFields }),
  z.object({
    kind: z.literal("apply-cleanup"),
    revision,
    unstagePaths: z.array(filePath).max(2000),
    ignorePatterns: z.array(ignorePatternSchema).max(500),
  }),
  z.object({ kind: z.literal("commit"), revision, message: z.string().trim().min(1).max(8000), noVerify: z.boolean().optional() }),
  z.object({ kind: z.literal("message"), revision, ...modelRunFields }),
  z.object({ kind: z.literal("inspect"), operation: syncKind, remote: z.string().optional() }),
  z.object({ kind: z.literal("sync"), plan: syncPlanSchema }),
  z.object({ kind: z.literal("merge"), plan: syncPlanSchema, ...modelRunFields }),
  z.object({ kind: z.literal("resolve"), ...modelRunFields }),
  z.object({ kind: z.literal("finish"), revision, noVerify: z.boolean().optional() }),
  z.object({ kind: z.literal("abort"), revision }),
]);
export type GitAction = z.infer<typeof gitActionSchema>;

const actionResult = z.object({
  message: z.string().optional(),
  plan: syncPlanSchema.optional(),
  notice: z.string().optional(),
  cleanup: cleanupReportSchema.optional(),
});
export type ActionResult = z.infer<typeof actionResult>;

export const workspaceGitAction = defineRpc({
  name: "git.start-action",
  input: z.object({ workspaceId, action: gitActionSchema }),
  output: z.object({ id: z.string() }),
});

export const workspaceGitActionResult = defineRpc({
  name: "git.action-result",
  input: z.object({ workspaceId, id: z.string() }),
  output: z.discriminatedUnion("status", [
    z.object({ status: z.literal("pending") }),
    z.object({ status: z.literal("done"), result: actionResult }),
    z.object({ status: z.literal("cancelled") }),
    z.object({
      status: z.literal("error"),
      error: z.string(),
      canRetryNoVerify: z.boolean().optional(),
      timedOut: z.boolean().optional(),
    }),
  ]),
});

export const cancelCommitMessage = defineRpc({
  name: "git.cancel-commit-message",
  input: z.object({ workspaceId, id: z.string() }),
  output: z.object({}),
});
