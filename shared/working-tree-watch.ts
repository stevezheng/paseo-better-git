import { defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const workingTreeWatch = defineSubscription({
  name: "git.working-tree-watch",
  input: z.object({ workspaceId: z.string().min(1), attempt: z.number().int().nonnegative() }),
  event: z.object({ type: z.literal("refresh") }),
});
