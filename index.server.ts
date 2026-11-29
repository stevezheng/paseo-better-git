import type { PluginServerContribution, PluginServerContext } from "@getpaseo/plugin/server";
import { workspaceGraph } from "./shared/git.ts";
import { readGraph } from "./server/history.ts";
import { workspaceCheckout } from "./server/git.ts";
import { changeSummary, filePatch } from "./shared/diff.ts";
import { readChanges, readPatch } from "./server/diff.ts";
import { branchAction } from "./shared/branch-actions.ts";
import { runBranchAction } from "./server/branch-actions.ts";

export default function contribute(server: PluginServerContext): ReturnType<PluginServerContribution> {
  server.handle(workspaceGraph, async ({ workspaceId, ...input }, { paseo }) =>
    readGraph((await workspaceCheckout(paseo, workspaceId)).cwd, input),
  );
  server.handle(changeSummary, async ({ workspaceId, ...revisions }, { paseo }) =>
    readChanges((await workspaceCheckout(paseo, workspaceId)).cwd, revisions),
  );
  server.handle(filePatch, async ({ workspaceId, file, ...revisions }, { paseo }) =>
    readPatch((await workspaceCheckout(paseo, workspaceId)).cwd, revisions, file),
  );
  server.handle(branchAction, async ({ workspaceId, action }, { paseo }) => {
    const { cwd, isolated } = await workspaceCheckout(paseo, workspaceId);
    return runBranchAction(cwd, action, isolated);
  });
  return () => {};
}
