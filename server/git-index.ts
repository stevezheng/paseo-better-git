import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readFile, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { commitConfigArgs, commitTimeout, git, gitPreview, tagCommitFailure } from "./git.ts";

const unmergedCodes = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);
const operationFiles = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "sequencer"];
const patchLimit = 32_000;
const stagedRawArgs = [
  "--no-optional-locks", "diff", "--cached", "--raw", "--no-abbrev", "--no-renames", "--no-ext-diff", "-z",
  "--ignore-submodules=none",
];
const unmergedArgs = ["--no-optional-locks", "ls-files", "--unmerged", "-z"];

function computeRevision(branch: string | null, head: string | null, index: string, unmerged: string) {
  return createHash("sha256").update(JSON.stringify([branch, head, index, unmerged])).digest("hex");
}

function readBusyGit(gitDir: string) {
  return Promise.all(operationFiles.map((name) => lstat(join(gitDir, name)).then(() => true, (error) => {
    if (error.code === "ENOENT") return false;
    throw error;
  }))).then((operations) => operations.some(Boolean));
}

export async function optionalFile(path: string) {
  return readFile(path, "utf8").catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
}

export async function checkoutIdentity(cwd: string) {
  const [branch, head, gitDir] = await Promise.all([
    git(cwd, ["symbolic-ref", "--quiet", "HEAD"]).then((value) => value.trimEnd().slice("refs/heads/".length), () => null),
    git(cwd, ["rev-parse", "--verify", "HEAD"]).then((value) => value.trimEnd(), () => null),
    git(cwd, ["rev-parse", "--absolute-git-dir"]).then((value) => value.replace(/\r?\n$/, "")),
  ]);
  return { branch, head, gitDir };
}

export async function readRevisionState(cwd: string) {
  const identity = await checkoutIdentity(cwd);
  const [index, unmerged, busyGit] = await Promise.all([
    git(cwd, stagedRawArgs),
    git(cwd, unmergedArgs),
    readBusyGit(identity.gitDir),
  ]);
  const revision = computeRevision(identity.branch, identity.head, index, unmerged);
  return { ...identity, index, unmerged, revision, busyGit };
}

export async function readIndex(cwd: string) {
  const identity = await checkoutIdentity(cwd);
  const [status, index, unmerged, busyGit] = await Promise.all([
    git(cwd, ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all",
      "--ignore-submodules=none"]),
    git(cwd, stagedRawArgs),
    git(cwd, unmergedArgs),
    readBusyGit(identity.gitDir),
  ]);
  const revision = computeRevision(identity.branch, identity.head, index, unmerged);
  const files = status.split("\0").filter(Boolean).map((record) => {
    const code = record.slice(0, 2);
    const conflict = unmergedCodes.has(code);
    return {
      path: record.slice(3),
      staged: conflict || code[0] === " " || code === "??" ? null : code[0],
      unstaged: conflict || code[1] === " " ? null : code[1],
      conflict,
    };
  });
  return { ...identity, revision, files, busyGit };
}

export function requireRevision(current: string, expected: string) {
  if (current !== expected) throw new Error("暂存区或当前分支已变化，请刷新后重新确认。");
}

const pathChunkSize = 200;

async function runChunkedGit(cwd: string, args: string[], paths: readonly string[]) {
  for (let i = 0; i < paths.length; i += pathChunkSize) {
    await git(cwd, ["--literal-pathspecs", ...args, "--", ...paths.slice(i, i + pathChunkSize)]);
  }
}

export async function changeStage(cwd: string, path: string, staged: boolean, expected: string) {
  await changeStagePaths(cwd, [path], staged, expected);
}

export async function changeStagePaths(cwd: string, paths: readonly string[], staged: boolean, expected: string) {
  const index = await readIndex(cwd);
  requireRevision(index.revision, expected);
  const byPath = new Map(index.files.map((file) => [file.path, file]));
  const targets = [...new Set(paths)].filter((path) => {
    const file = byPath.get(path);
    return Boolean(file && (staged ? file.unstaged || file.conflict : file.staged));
  });
  if (!targets.length) throw new Error("文件状态已变化，请刷新后重试。");
  if (!staged && index.busyGit) throw new Error("请完成或取消当前 Git 操作后再取消暂存。");
  const args = staged ? ["add"] : index.head ? ["restore", "--staged"] : ["rm", "--cached", "-f"];
  await runChunkedGit(cwd, args, targets);
}

export async function stageAll(cwd: string, expected: string) {
  const index = await readIndex(cwd);
  requireRevision(index.revision, expected);
  if (index.busyGit) throw new Error("请先完成或取消当前 Git 操作。");
  const targets = index.files.filter((file) => !file.conflict && file.unstaged).map((file) => file.path);
  if (!targets.length) return;
  await runChunkedGit(cwd, ["add"], targets);
}

export async function unstageAll(cwd: string, expected: string) {
  const index = await readIndex(cwd);
  requireRevision(index.revision, expected);
  if (index.busyGit) throw new Error("请完成或取消当前 Git 操作后再取消暂存。");
  if (!index.files.some((file) => file.staged)) return;
  const args = index.head ? ["restore", "--staged", "--", "."] : ["rm", "--cached", "-r", "-f", "--", "."];
  await git(cwd, args);
}

export async function applyCleanup(
  cwd: string,
  expected: string,
  unstagePaths: readonly string[],
  ignorePatterns: readonly string[],
) {
  const index = await readIndex(cwd);
  requireRevision(index.revision, expected);
  const byPath = new Map(index.files.map((file) => [file.path, file]));
  const stagedTargets = [...new Set(unstagePaths)].filter((path) => Boolean(byPath.get(path)?.staged));
  const uniquePatterns = [...new Set(ignorePatterns.map((pattern) => pattern.trim()).filter(Boolean))];
  if (stagedTargets.length && index.busyGit) throw new Error("请完成或取消当前 Git 操作后再取消暂存。");
  if (!stagedTargets.length && !uniquePatterns.length) return { notice: "没有需要应用的清理项。" };

  let addedPatterns = 0;
  if (uniquePatterns.length) {
    const ignoreFile = join(cwd, ".gitignore");
    const info = await lstat(ignoreFile).catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (info && !info.isFile()) throw new Error(".gitignore 不是普通文件，无法写入。");
    const existingText = info ? await readFile(ignoreFile, "utf8") : "";
    const existingLines = new Set(existingText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
    const fresh = uniquePatterns.filter((pattern) => !existingLines.has(pattern));
    if (fresh.length) {
      const prefix = existingText.length > 0 && !existingText.endsWith("\n") ? "\n" : "";
      await writeFile(ignoreFile, `${existingText}${prefix}${fresh.join("\n")}\n`, "utf8");
      addedPatterns = fresh.length;
    }
  }

  if (stagedTargets.length) {
    const args = index.head ? ["restore", "--staged"] : ["rm", "--cached", "-f"];
    await runChunkedGit(cwd, args, stagedTargets);
  }

  const parts: string[] = [];
  if (stagedTargets.length) parts.push(`已取消暂存 ${stagedTargets.length} 个文件`);
  if (addedPatterns) parts.push(`已写入 ${addedPatterns} 条规则到 .gitignore`);
  else if (uniquePatterns.length) parts.push("所选规则已存在于 .gitignore");
  return { notice: `${parts.join("，")}。` };
}

export async function commitIndex(
  cwd: string,
  revision: string,
  message: string,
  options?: { timeout?: number; noVerify?: boolean },
) {
  const state = await readRevisionState(cwd);
  requireRevision(state.revision, revision);
  if (state.busyGit || !state.branch || state.unmerged.length > 0 || state.index.length === 0) {
    throw new Error("请在当前分支暂存改动，或先完成当前 Git 操作。");
  }
  const args = [
    ...commitConfigArgs,
    "commit",
    ...(options?.noVerify ? ["--no-verify"] : []),
    "--file=-",
  ];
  try {
    await git(cwd, args, {
      stdin: message,
      timeout: options?.timeout ?? commitTimeout,
      preserveLocale: true,
    });
  } catch (error) {
    await tagCommitFailure(cwd, error, options?.noVerify);
  }
}

export async function checkoutFile(cwd: string, path: string) {
  const target = resolve(cwd, path);
  if (!target.startsWith(`${cwd}${sep}`)) return null;
  let parent = cwd;
  for (const part of path.split("/")) {
    parent = join(parent, part);
    const info = await lstat(parent).catch((error) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
      throw error;
    });
    if (!info || (parent === target ? !info.isFile() : !info.isDirectory())) return null;
    if (parent === target) return { target, size: info.size };
  }
  return null;
}

export async function actionPatch(cwd: string, path: string, kind: "staged" | "unstaged" | "conflict") {
  const index = await readIndex(cwd);
  const file = index.files.find((candidate) => candidate.path === path);
  if (!file) throw new Error("该文件当前没有改动。");
  const diffArgs = ["--literal-pathspecs", "diff", "--no-ext-diff", "--no-textconv", "--no-color"];
  if (kind === "unstaged" && file.unstaged === "?") {
    const preview = await readCheckoutPreview(cwd, path, patchLimit, patchLimit);
    if (!preview || preview.truncated) return { text: "此文件无法预览或超出预览大小。", truncated: true };
    return { text: preview.binary ? "二进制文件" : preview.text, truncated: false };
  }
  return gitPreview(cwd, [...diffArgs, ...(kind === "staged" ? ["--cached"] : kind === "conflict" ? ["--cc"] : []),
    "--", path], patchLimit);
}

export async function readCheckoutPreview(cwd: string, path: string, byteLimit: number, probeSize: number) {
  const file = await checkoutFile(cwd, path);
  if (!file) return null;
  const handle = await open(file.target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return null;
    const chunks: Buffer[] = [];
    let size = 0;
    while (size <= byteLimit) {
      const length = Math.min(size < probeSize ? probeSize - size : 65_536, byteLimit + 1 - size);
      const buffer = Buffer.allocUnsafe(length);
      const { bytesRead } = await handle.read(buffer, 0, length, null);
      if (!bytesRead) break;
      const bytes = buffer.subarray(0, bytesRead);
      if (size < probeSize && bytes.includes(0)) return { binary: true, text: "", truncated: stat.size > byteLimit };
      chunks.push(bytes);
      size += bytesRead;
    }
    const truncated = size > byteLimit;
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(
      Buffer.concat(chunks, Math.min(byteLimit, size)), { stream: truncated },
    );
    return { binary: false, text, truncated };
  } finally {
    await handle.close();
  }
}
