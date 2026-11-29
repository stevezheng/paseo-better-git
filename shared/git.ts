import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const oidSchema = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
export const scopeSchema = z.enum(["branch", "local", "all"]);
const revisionSchema = z.string().regex(/^refs\/(?:heads|remotes)\/[^\x00-\x20]+$/);
export const workspaceIdSchema = z.string().min(1);
export const gitPathSchema = z.string().min(1).refine((path) => !path.includes("\0"));

const refSchema = z.object({
  name: z.string(),
  label: z.string(),
  oid: oidSchema,
  kind: z.enum(["branch", "remote", "tag"]),
  checkedOutAt: z.string().nullable(),
});

const commitSchema = z.object({
  oid: oidSchema,
  parents: z.array(oidSchema),
  subject: z.string(),
  body: z.string(),
  author: z.string(),
  date: z.string(),
});

const cursorSchema = z.object({
  offset: z.number().int().positive(),
  tips: z.array(oidSchema),
});

const historyInputSchema = z.object({
  scope: scopeSchema,
  preview: revisionSchema.nullable(),
  cursor: cursorSchema.nullable(),
  path: gitPathSchema.optional(),
});

const snapshotSchema = z.object({
  branch: z.string().nullable(),
  head: oidSchema.nullable(),
  changed: z.number().int().nonnegative(),
  untracked: z.number().int().nonnegative(),
  mainCheckout: z.boolean(),
  refs: z.array(refSchema),
});

export const workspaceGraph = defineRpc({
  name: "git.graph",
  input: historyInputSchema.extend({ workspaceId: workspaceIdSchema }),
  output: z.object({
    snapshot: snapshotSchema.nullable(),
    commits: z.array(commitSchema),
    next: cursorSchema.nullable(),
  }),
});

export type Scope = z.infer<typeof scopeSchema>;
export type GitRef = z.infer<typeof refSchema>;
export type Commit = z.infer<typeof commitSchema>;
export type HistoryCursor = z.infer<typeof cursorSchema>;
export type HistoryInput = z.infer<typeof historyInputSchema>;
export type GitSnapshot = z.infer<typeof snapshotSchema>;
