import { execFile, spawn } from "node:child_process";
import { realpath } from "node:fs/promises";
import { relative } from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";

export const gitOutputLimit = 16 * 1024 * 1024;
const defaultTimeout = 20_000;

function gitEnvironment() {
  return {
    ...process.env,
    GIT_NO_LAZY_FETCH: "1",
    GIT_TERMINAL_PROMPT: "0",
    LC_ALL: "C",
  };
}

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
      env: gitEnvironment(),
      maxBuffer: gitOutputLimit,
      timeout: options?.timeout ?? defaultTimeout,
    }, (error, stdout, stderr) => {
      if (error) {
        reject(Object.assign(new Error(stderr.trim() || (error.killed ? "Git 操作超时。" : error.message)), { stdout }));
      } else {
        resolve(stdout);
      }
    });
    child.stdin?.on("error", () => {});
    child.stdin?.end(options?.stdin);
  });
}

async function* gitChunks(cwd: string, args: string[], stdin?: string) {
  const child = spawn("git", args, { cwd, env: gitEnvironment() });
  let failure: Error | undefined;
  let stderr = "";
  child.on("error", (error) => { failure ??= error; });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk.slice(0, 4096 - stderr.length);
  });
  child.stdin.on("error", () => {});
  const closed = new Promise<number | null>((resolve) => child.once("close", resolve));
  const timer = setTimeout(() => {
    failure ??= new Error("Git 操作超时。");
    child.kill("SIGKILL");
  }, defaultTimeout);

  try {
    child.stdin.end(stdin);
    yield* child.stdout.setEncoding("utf8").iterator({ destroyOnReturn: false }) as AsyncIterable<string>;
  } finally {
    const cancelled = !child.stdout.readableEnded && child.exitCode === null && child.kill("SIGKILL");
    if (!child.stdout.readableEnded) child.stdout.destroy();
    const code = await closed;
    clearTimeout(timer);
    if (failure) throw failure;
    if (code !== 0 && !(cancelled && child.signalCode === "SIGKILL")) {
      throw new Error(stderr.trim() || "Git 命令执行失败。");
    }
  }
}

export async function gitPreview(cwd: string, args: string[], charLimit: number, lineLimit = Infinity) {
  let text = "";
  let lines = 1;
  for await (const chunk of gitChunks(cwd, args)) {
    let end = Math.min(chunk.length, charLimit - text.length);
    if (Number.isFinite(lineLimit)) {
      for (let pos = chunk.indexOf("\n"); pos >= 0 && pos < end; pos = chunk.indexOf("\n", pos + 1)) {
        if (++lines > lineLimit) {
          end = pos;
          break;
        }
      }
    }
    text += chunk.slice(0, end);
    if (end < chunk.length) return { text: text.replace(/[\uD800-\uDBFF]$/, ""), truncated: true };
  }
  return { text, truncated: false };
}

export async function* gitRecords(cwd: string, args: string[], columns: number, stdin: string) {
  let field = "";
  let record: string[] = [];
  for await (const chunk of gitChunks(cwd, args, stdin)) {
    let start = 0;
    for (let end = chunk.indexOf("\0"); end !== -1; end = chunk.indexOf("\0", start)) {
      if (field.length + end - start > gitOutputLimit) throw new Error("Git 输出字段超出大小限制。");
      record.push(field + chunk.slice(start, end));
      field = "";
      start = end + 1;
      if (record.length === columns) {
        yield record;
        record = [];
      }
    }
    field += chunk.slice(start);
    if (field.length > gitOutputLimit) throw new Error("Git 输出字段超出大小限制。");
  }
  if (field || record.length) throw new Error("Git 输出不完整。");
}
