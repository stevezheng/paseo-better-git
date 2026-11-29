import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { relative } from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";

export async function workspaceCheckout(paseo: PluginHandlerContext["paseo"], id: string) {
  const workspace = await paseo.workspaces.ref(id).refresh();
  if (workspace?.projectKind !== "git" || !workspace.workspaceDirectory) {
    throw new Error("此工作区没有可用的 Git 仓库。");
  }
  const root = await git(workspace.workspaceDirectory, ["rev-parse", "--show-toplevel"]);
  return { cwd: root.replace(/\r?\n$/, ""), isolated: workspace.workspaceKind === "worktree" };
}

export async function readStatus(cwd: string) {
  const status = await git(cwd, [
    "--no-optional-locks", "status", "--porcelain=v2", "--branch", "-z",
    "--untracked-files=all", "--ignore-submodules=none",
  ]);
  let branch: string | null = null;
  let head: string | null = null;
  let changed = 0;
  let untracked = 0;
  const records = status.split("\0");
  for (let index = 0; index < records.length; index++) {
    const record = records[index];
    if (record.startsWith("# branch.oid ") && record !== "# branch.oid (initial)") {
      head = record.slice("# branch.oid ".length);
    } else if (record.startsWith("# branch.head ") && record !== "# branch.head (detached)") {
      branch = record.slice("# branch.head ".length);
    } else if (record.startsWith("? ")) {
      untracked++;
    } else if (/^[12u] /.test(record)) {
      changed++;
      if (record.startsWith("2 ")) index++;
    }
  }
  return { branch, head, changed, untracked };
}

export async function readWorktrees(cwd: string) {
  const [root, output] = await Promise.all([
    realpath(cwd),
    git(cwd, ["worktree", "list", "--porcelain", "-z"]),
  ]);
  const records = output.split("\0\0").filter(Boolean).map((record) => record.split("\0"));
  const occupied = new Map<string, string>();
  for (const [directory, ...details] of records) {
    const path = directory.slice("worktree ".length);
    const branch = details.find((field) => field.startsWith("branch "));
    if (branch && relative(root, path)) occupied.set(branch.slice("branch ".length), path);
  }
  const main = records[0];
  const mainCheckout = Boolean(main && !main.includes("bare") && !relative(root, main[0].slice("worktree ".length)));
  return { mainCheckout, occupied };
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
