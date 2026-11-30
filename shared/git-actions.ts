import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { oidSchema } from "./git.ts";

const workspaceId = z.string().min(1);
const filePath = z.string().min(1).max(4096).refine((path) =>
  !path.includes("\0") && !path.startsWith("/") &&
  path.split("/").every((part) => part && part !== "." && part !== ".." && part.toLowerCase() !== ".git"));
const modelId = z.string().min(1).max(512);
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const syncKind = z.enum(["pull", "push"]);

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
  version: 1,
  schema: z.object({ hosts: z.record(z.string(), modelId).default({}) }),
});

export const gitActionModels = defineRpc({
  name: "git.action-models",
  input: z.object({ workspaceId }),
  output: z.array(z.object({ id: modelId, name: z.string(), provider: z.string() })),
});

export const gitActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("stage"), path: filePath, revision }),
  z.object({ kind: z.literal("unstage"), path: filePath, revision }),
  z.object({ kind: z.literal("commit"), revision, message: z.string().trim().min(1).max(8000) }),
  z.object({ kind: z.literal("message"), revision, model: modelId }),
  z.object({ kind: z.literal("inspect"), operation: syncKind, remote: z.string().optional() }),
  z.object({ kind: z.literal("sync"), plan: syncPlanSchema }),
  z.object({ kind: z.literal("merge"), plan: syncPlanSchema, model: modelId }),
  z.object({ kind: z.literal("resolve"), model: modelId }),
  z.object({ kind: z.literal("finish"), revision }),
  z.object({ kind: z.literal("abort"), revision }),
]);
export type GitAction = z.infer<typeof gitActionSchema>;

const actionResult = z.object({
  message: z.string().optional(),
  plan: syncPlanSchema.optional(),
  notice: z.string().optional(),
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
    z.object({ status: z.literal("error"), error: z.string() }),
  ]),
});
