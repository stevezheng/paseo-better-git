import type { PluginServerContribution, PluginServerContext } from "@getpaseo/plugin/server";
import { workspaceBodyMatches, workspaceGraph, workspaceSnapshot } from "./shared/git.ts";
import { readBodyMatches, readGraph, readSnapshot } from "./server/history.ts";
import { workspaceCheckout } from "./server/git.ts";
import { changeSummary, filePatch, workingChanges, workingPatch } from "./shared/diff.ts";
import { readChanges, readPatch, readWorkingChanges, readWorkingPatch } from "./server/diff.ts";
import { branchAction } from "./shared/branch-actions.ts";
import { runBranchAction } from "./server/branch-actions.ts";
import { registerGitActions, runExclusiveGit } from "./server/git-actions.ts";
import { watchWorkingTree } from "./server/working-tree-watch.ts";
import { workingTreeWatch } from "./shared/working-tree-watch.ts";

export default function contribute(server: PluginServerContext): ReturnType<PluginServerContribution> {
  registerGitActions(server);
  server.handle(workingTreeWatch, async ({ workspaceId }, { paseo, push, signal }) => {
    const { cwd } = await workspaceCheckout(paseo, workspaceId);
    await watchWorkingTree(cwd, signal, () => push({ type: "refresh" }));
  });
  server.handle(workspaceSnapshot, async ({ workspaceId }, { paseo }) =>
    readSnapshot((await workspaceCheckout(paseo, workspaceId)).cwd),
  );
  server.handle(workspaceGraph, async ({ workspaceId, ...input }, { paseo }) =>
    readGraph((await workspaceCheckout(paseo, workspaceId)).cwd, input),
  );
  server.handle(workspaceBodyMatches, async ({ workspaceId, oids, keyword }, { paseo }) =>
    readBodyMatches((await workspaceCheckout(paseo, workspaceId)).cwd, oids, keyword),
  );
  server.handle(changeSummary, async ({ workspaceId, ...revisions }, { paseo }) =>
    readChanges((await workspaceCheckout(paseo, workspaceId)).cwd, revisions),
  );
  server.handle(filePatch, async ({ workspaceId, file, ...revisions }, { paseo }) =>
    readPatch((await workspaceCheckout(paseo, workspaceId)).cwd, revisions, file),
  );
  server.handle(workingChanges, async ({ workspaceId }, { paseo }) =>
    readWorkingChanges((await workspaceCheckout(paseo, workspaceId)).cwd),
  );
  server.handle(workingPatch, async ({ workspaceId, file }, { paseo }) =>
    readWorkingPatch((await workspaceCheckout(paseo, workspaceId)).cwd, file),
  );
  server.handle(branchAction, async ({ workspaceId, action }, { paseo }) => {
    const { cwd, isolated } = await workspaceCheckout(paseo, workspaceId);
    return runExclusiveGit(cwd, () => runBranchAction(cwd, action, isolated));
  });
  return () => {};
}
