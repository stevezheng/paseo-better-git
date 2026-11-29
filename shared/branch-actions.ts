import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { oidSchema, workspaceIdSchema } from "./git.ts";

export const checkoutBlockedByWorktree = "只可在仓库主检出目录切换分支。";
export const checkoutBlockedByChanges = "请先处理未提交改动，再切换分支。";

const actionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("create"), name: z.string().min(1).max(1024), from: oidSchema }),
  z.object({ kind: z.literal("switch"), ref: z.string().regex(/^refs\/heads\/[^\x00-\x20]+$/) }),
  z.object({ kind: z.literal("fetch") }),
]);

export const branchAction = defineRpc({
  name: "git.branch-action",
  input: z.object({ workspaceId: workspaceIdSchema, action: actionSchema }),
  output: z.object({ warning: z.string().nullable() }),
});

export type BranchAction = z.infer<typeof actionSchema>;
