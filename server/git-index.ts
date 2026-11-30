import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { git } from "./git.ts";

const unmergedCodes = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);
const operationFiles = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "sequencer"];
const patchLimit = 32_000;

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

export async function readIndex(cwd: string) {
  const identity = await checkoutIdentity(cwd);
  const [status, index, unmerged, operations] = await Promise.all([
    git(cwd, ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all",
      "--ignore-submodules=none"]),
    git(cwd, ["diff", "--cached", "--raw", "--no-abbrev", "--no-renames", "--no-ext-diff", "-z", "--ignore-submodules=none"]),
    git(cwd, ["ls-files", "--unmerged", "-z"]),
    Promise.all(operationFiles.map((name) => lstat(join(identity.gitDir, name)).then(() => true, (error) => {
      if (error.code === "ENOENT") return false;
      throw error;
    }))),
  ]);
  const revision = createHash("sha256").update(JSON.stringify([identity.branch, identity.head, index, unmerged])).digest("hex");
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
  return { ...identity, revision, files, busyGit: operations.some(Boolean) };
}

export function requireRevision(current: string, expected: string) {
  if (current !== expected) throw new Error("暂存区或当前分支已变化，请刷新后重新确认。");
}

export async function changeStage(cwd: string, path: string, staged: boolean, expected: string) {
  const index = await readIndex(cwd);
  requireRevision(index.revision, expected);
  const file = index.files.find((candidate) => candidate.path === path);
  if (!file || (staged ? !file.unstaged && !file.conflict : !file.staged)) {
    throw new Error("文件状态已变化，请刷新后重试。");
  }
  if (!staged && index.busyGit) throw new Error("请完成或取消当前 Git 操作后再取消暂存。");
  const args = staged ? ["add"] : index.head ? ["restore", "--staged"] : ["rm", "--cached", "-f"];
  await git(cwd, ["--literal-pathspecs", ...args, "--", path]);
}

export async function commitIndex(cwd: string, revision: string, message: string) {
  const index = await readIndex(cwd);
  requireRevision(index.revision, revision);
  if (index.busyGit || !index.branch || !index.files.some((file) => file.staged)) {
    throw new Error("请在当前分支暂存改动，或先完成当前 Git 操作。");
  }
  await git(cwd, ["commit", "--file=-"], { stdin: message });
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
  let text: string;
  if (kind === "unstaged" && file.unstaged === "?") {
    const target = await checkoutFile(cwd, path);
    if (!target || target.size > patchLimit) return { text: "此文件无法预览或超出预览大小。", truncated: true };
    const content = await readFile(target.target);
    text = content.includes(0) ? "二进制文件" : content.toString("utf8");
  } else {
    text = await git(cwd, [...diffArgs, ...(kind === "staged" ? ["--cached"] : kind === "conflict" ? ["--cc"] : []),
      "--", path]);
  }
  return { text: text.slice(0, patchLimit), truncated: text.length > patchLimit };
}
