import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { oidSchema, workspaceIdSchema } from "./git.ts";

const pathSchema = z.string().min(1).refine((path) => !path.includes("\0"));
const fileSchema = z.object({
  status: z.string(),
  path: pathSchema,
  previousPath: pathSchema.nullable(),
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

export type ChangedFile = z.infer<typeof fileSchema>;
export type Revisions = z.infer<typeof revisionsSchema>;
