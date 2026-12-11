import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { historyWindowSize } from "./history-limits.ts";

export const oidSchema = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
export const scopeSchema = z.enum(["branch", "local", "all"]);
export const workspaceIdSchema = z.string().min(1);
export const gitPathSchema = z.string().min(1).refine((path) => !path.includes("\0"));
export const missingWorkspaceDirectoryPrefix = "工作区目录不存在";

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
  author: z.string(),
  date: z.string(),
});

const historyInputSchema = z.object({
  tips: z.array(oidSchema),
  offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - historyWindowSize),
  withBoundary: z.boolean(),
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

const graphBoundarySchema = z.object({
  pending: z.array(z.object({ oid: oidSchema, color: z.number().int().nonnegative() })),
  nextColor: z.number().int().nonnegative(),
});

export const workspaceSnapshot = defineRpc({
  name: "git.snapshot",
  input: z.object({ workspaceId: workspaceIdSchema }),
  output: snapshotSchema,
});

export const workspaceGraph = defineRpc({
  name: "git.graph",
  input: historyInputSchema.extend({ workspaceId: workspaceIdSchema }),
  output: z.object({
    boundary: graphBoundarySchema.nullable(),
    commits: z.array(commitSchema),
    next: z.number().int().positive().nullable(),
  }),
});

export const workspaceBodyMatches = defineRpc({
  name: "git.body-matches",
  input: z.object({
    workspaceId: workspaceIdSchema,
    oids: z.array(oidSchema).max(historyWindowSize),
    keyword: z.string().min(1),
  }),
  output: z.array(oidSchema),
});

export type Scope = z.infer<typeof scopeSchema>;
export type GitRef = z.infer<typeof refSchema>;
export type Commit = z.infer<typeof commitSchema>;
export type GraphBoundary = z.infer<typeof graphBoundarySchema>;
export type HistoryInput = z.infer<typeof historyInputSchema>;
export type GitSnapshot = z.infer<typeof snapshotSchema>;
