import type { PluginClientContext } from "@getpaseo/plugin/client";
import { GitPanel } from "./client/git-panel.tsx";

export default function contribute(client: PluginClientContext) {
  return client.addWorkspacePanel({
    id: "history",
    title: "Better Git",
    icon: "GitGraph",
    locations: ["workspace", "explorer"],
    Component: GitPanel,
  });
}
