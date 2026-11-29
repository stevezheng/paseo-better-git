import type { PluginServerContribution, PluginServerContext } from "@getpaseo/plugin/server";
import { workspaceGraph } from "./shared/git.ts";
import { readGraph } from "./server/history.ts";
import { workspaceDirectory } from "./server/git.ts";
import { changeSummary, filePatch } from "./shared/diff.ts";
import { readChanges, readPatch } from "./server/diff.ts";

export default function contribute(server: PluginServerContext): ReturnType<PluginServerContribution> {
  server.handle(workspaceGraph, async ({ workspaceId, ...input }, { paseo }) =>
    readGraph(await workspaceDirectory(paseo, workspaceId), input),
  );
  server.handle(changeSummary, async ({ workspaceId, ...revisions }, { paseo }) =>
    readChanges(await workspaceDirectory(paseo, workspaceId), revisions),
  );
  server.handle(filePatch, async ({ workspaceId, file, ...revisions }, { paseo }) =>
    readPatch(await workspaceDirectory(paseo, workspaceId), revisions, file),
  );
  return () => {};
}
