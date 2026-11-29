import type { PluginServerContribution, PluginServerContext } from "@getpaseo/plugin/server";
import { workspaceGraph } from "./shared/git.ts";
import { readGraph } from "./server/history.ts";
import { workspaceDirectory } from "./server/git.ts";

export default function contribute(server: PluginServerContext): ReturnType<PluginServerContribution> {
  server.handle(workspaceGraph, async ({ workspaceId, ...input }, { paseo }) =>
    readGraph(await workspaceDirectory(paseo, workspaceId), input),
  );
  return () => {};
}
