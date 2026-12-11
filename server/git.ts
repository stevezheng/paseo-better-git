import { execFile, spawn, type ExecFileException } from "node:child_process";
import { constants } from "node:fs";
import { access, realpath, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { missingWorkspaceDirectoryPrefix } from "../shared/git.ts";

export const gitOutputLimit = 16 * 1024 * 1024;
const defaultTimeout = 20_000;
export const commitTimeout = 120_000;
export const commitConfigArgs = ["-c", "gc.auto=0", "-c", "maintenance.auto=0"];
const failureOutputLimit = 16_000;
const failureHeadLimit = 2_000;
const failureTailLimit = 13_500;
const timeoutTailLimit = 1_500;
const commitHookNames = ["pre-commit", "commit-msg"] as const;

export type GitError = Error & {
  stdout?: string;
  stderr?: string;
  timedOut?: boolean;
  canRetryNoVerify?: boolean;
};

export function gitEnvironment(options?: { preserveLocale?: boolean }): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_NO_LAZY_FETCH: "1",
    GIT_TERMINAL_PROMPT: "0",
  };
  if (!options?.preserveLocale) {
    env.LC_ALL = "C";
  }
  return env;
}

async function directoryExists(directory: string): Promise<boolean> {
  try {
    return (await stat(directory)).isDirectory();
  } catch {
    return false;
  }
}

export async function workspaceCheckout(paseo: PluginHandlerContext["paseo"], id: string) {
  const workspace = await paseo.workspaces.ref(id).refresh();
  if (workspace?.projectKind !== "git" || !workspace.workspaceDirectory) {
    throw new Error("此工作区没有可用的 Git 仓库。");
  }
  if (!await directoryExists(workspace.workspaceDirectory)) {
    const reason = workspace.workspaceKind === "worktree"
      ? "该 worktree 目录可能已被删除或清理"
      : "该工作区目录可能已被移动或删除";
    throw new Error(`${missingWorkspaceDirectoryPrefix}（${reason}）：${workspace.workspaceDirectory}`);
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

const ansiPattern = /\u001B(?:\][^\u0007\u001B]*(?:\u0007|\u001B\\)|\[[0-?]*[ -/]*[@-~])/g;

function cleanTerminalOutput(text: string) {
  return text
    .replace(ansiPattern, "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => (line.includes("\r") ? line.split("\r").filter(Boolean).at(-1) ?? "" : line))
    .join("\n")
    .trim();
}

function combineGitOutput(stdout: string, stderr: string) {
  const errText = cleanTerminalOutput(stderr);
  const outText = cleanTerminalOutput(stdout);
  if (errText && outText) {
    if (errText.includes(outText)) return errText;
    if (outText.includes(errText)) return outText;
    return `${errText}\n\n${outText}`;
  }
  return errText || outText;
}

function truncateFailureOutput(text: string) {
  if (text.length <= failureOutputLimit) return text;
  const omitted = text.length - failureHeadLimit - failureTailLimit;
  const head = text.slice(0, failureHeadLimit).trimEnd();
  const tail = text.slice(-failureTailLimit).trimStart();
  return `${head}\n\n…（已省略中间 ${omitted} 个字符）…\n\n${tail}`;
}

export function formatGitFailure(
  error: ExecFileException,
  stdout: string,
  stderr: string,
  timeoutMs: number,
  options?: { cwd?: string; cwdExists?: boolean },
) {
  const combined = combineGitOutput(stdout, stderr);
  const timedOut = Boolean(error.killed && error.code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER");
  if (timedOut) {
    const summary = `Git 操作超时（已超过 ${Math.max(1, Math.round(timeoutMs / 1000))} 秒）。`;
    if (!combined) return summary;
    const tail = combined.length > timeoutTailLimit ? `…\n${combined.slice(-timeoutTailLimit).trimStart()}` : combined;
    return `${summary}\n${tail}`;
  }
  if (combined) return truncateFailureOutput(combined);
  if (error.code === "ENOENT") {
    if (options?.cwdExists === false) {
      return options.cwd
        ? `${missingWorkspaceDirectoryPrefix}（可能已被删除或清理）：${options.cwd}`
        : `${missingWorkspaceDirectoryPrefix}（可能已被删除或清理）。`;
    }
    if (options?.cwdExists === true) {
      return "未找到 git 可执行文件，请检查 Git 是否已安装并位于 PATH 中。";
    }
  }
  return error.message;
}

export async function hasExecutableCommitHooks(cwd: string): Promise<boolean> {
  try {
    const rawHooksPath = (await git(cwd, ["rev-parse", "--git-path", "hooks"])).replace(/\r?\n$/, "");
    if (!rawHooksPath) return false;
    const hooksDir = resolve(cwd, rawHooksPath);
    const checks = await Promise.all(
      commitHookNames.map((name) => access(join(hooksDir, name), constants.X_OK).then(() => true, () => false)),
    );
    return checks.some(Boolean);
  } catch {
    return false;
  }
}

const nonHookCommitErrorPattern =
  /Author identity unknown|Please tell me who you are|Aborting commit due to empty commit message|unable to create '.*index\.lock'|nothing to commit/i;

export async function tagCommitFailure(cwd: string, error: unknown, noVerify?: boolean): Promise<never> {
  if (!noVerify && error instanceof Error) {
    const gitError = error as GitError;
    if (!nonHookCommitErrorPattern.test(gitError.message) && await hasExecutableCommitHooks(cwd)) {
      gitError.canRetryNoVerify = true;
    }
  }
  throw error;
}

export function git(
  cwd: string,
  args: string[],
  options?: { stdin?: string; timeout?: number; preserveLocale?: boolean },
) {
  const timeout = options?.timeout ?? defaultTimeout;
  return new Promise<string>((resolvePromise, reject) => {
    const child = execFile("git", args, {
      cwd,
      env: gitEnvironment({ preserveLocale: options?.preserveLocale }),
      maxBuffer: gitOutputLimit,
      timeout,
    }, (error, stdout, stderr) => {
      if (error) {
        const timedOut = Boolean(error.killed && error.code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER");
        const finish = (cwdExists?: boolean) => {
          const wrapped: GitError = Object.assign(
            new Error(formatGitFailure(error, stdout, stderr, timeout, { cwd, cwdExists })),
            { stdout, stderr, timedOut },
          );
          reject(wrapped);
        };
        if (error.code === "ENOENT") {
          void directoryExists(cwd).then(finish, () => finish(false));
        } else {
          finish();
        }
      } else {
        resolvePromise(stdout);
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
    if (failure) {
      const errno = failure as NodeJS.ErrnoException;
      if (errno.code === "ENOENT") {
        const cwdExists = await directoryExists(cwd);
        throw new Error(formatGitFailure(errno, "", stderr, defaultTimeout, { cwd, cwdExists }));
      }
      throw failure;
    }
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
