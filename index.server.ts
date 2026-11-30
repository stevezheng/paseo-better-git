import type { PluginServerContribution, PluginServerContext } from "@getpaseo/plugin/server";
import { workspaceBodyMatches, workspaceGraph, workspaceSnapshot } from "./shared/git.ts";
import { readBodyMatches, readGraph, readSnapshot } from "./server/history.ts";
import { workspaceCheckout } from "./server/git.ts";
import { changeSummary, filePatch } from "./shared/diff.ts";
import { readChanges, readPatch } from "./server/diff.ts";
import { branchAction } from "./shared/branch-actions.ts";
import { runBranchAction } from "./server/branch-actions.ts";

export default function contribute(server: PluginServerContext): ReturnType<PluginServerContribution> {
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
  server.handle(branchAction, async ({ workspaceId, action }, { paseo }) => {
    const { cwd, isolated } = await workspaceCheckout(paseo, workspaceId);
    return runBranchAction(cwd, action, isolated);
  });
  return () => {};
}
