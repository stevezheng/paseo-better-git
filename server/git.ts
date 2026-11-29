import { execFile } from "node:child_process";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";

export async function workspaceDirectory(paseo: PluginHandlerContext["paseo"], id: string) {
  const workspace = await paseo.workspaces.ref(id).refresh();
  if (workspace?.projectKind !== "git" || !workspace.workspaceDirectory) {
    throw new Error("此工作区没有可用的 Git 仓库。");
  }
  return workspace.workspaceDirectory;
}

export function git(cwd: string, args: string[], options?: { stdin?: string; timeout?: number }) {
  return new Promise<string>((resolve, reject) => {
    const child = execFile("git", args, {
      cwd,
      env: {
        ...process.env,
        GIT_NO_LAZY_FETCH: "1",
        GIT_TERMINAL_PROMPT: "0",
        LC_ALL: "C",
      },
      maxBuffer: 16 * 1024 * 1024,
      timeout: options?.timeout ?? 20_000,
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr.trim() || (error.killed ? "Git 操作超时。" : error.message)));
      } else {
        resolve(stdout);
      }
    });
    child.stdin?.on("error", () => {});
    child.stdin?.end(options?.stdin);
  });
}
