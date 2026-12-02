import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { gitPathSchema, oidSchema, workspaceIdSchema } from "./git.ts";

const fileSchema = z.object({
  status: z.string(),
  path: gitPathSchema,
  previousPath: gitPathSchema.nullable(),
  additions: z.number().int().nonnegative().nullable().optional(),
  deletions: z.number().int().nonnegative().nullable().optional(),
  staged: z.boolean().optional(),
});

const revisionsSchema = z.object({ base: oidSchema.nullable(), target: oidSchema });
const diffInput = revisionsSchema.extend({ workspaceId: workspaceIdSchema });

export const changeSummary = defineRpc({
  name: "git.changes",
  input: diffInput,
  output: z.object({
    message: z.string().nullable(),
    parents: z.array(oidSchema),
    files: z.array(fileSchema),
  }),
});

export const filePatch = defineRpc({
  name: "git.patch",
  input: diffInput.extend({ file: fileSchema }),
  output: z.object({ text: z.string(), truncated: z.boolean() }),
});

export const workingChanges = defineRpc({
  name: "git.working-changes",
  input: z.object({ workspaceId: workspaceIdSchema }),
  output: z.object({
    files: z.array(fileSchema),
  }),
});

export const workingPatch = defineRpc({
  name: "git.working-patch",
  input: z.object({ workspaceId: workspaceIdSchema, file: fileSchema }),
  output: z.object({ text: z.string(), truncated: z.boolean() }),
});

export type ChangedFile = z.infer<typeof fileSchema>;
export type Revisions = z.infer<typeof revisionsSchema>;
