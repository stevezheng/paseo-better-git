import { realpath } from "node:fs/promises";
import { checkoutBlockedByChanges, checkoutBlockedByWorktree, type BranchAction } from "../shared/branch-actions.ts";
import { git, readStatus, readWorktrees } from "./git.ts";

async function switchBranch(cwd: string, ref: string, isolated: boolean) {
  if (isolated) throw new Error(checkoutBlockedByWorktree);
  const { mainCheckout, occupied } = await readWorktrees(cwd);
  if (!mainCheckout) throw new Error(checkoutBlockedByWorktree);
  const usedBy = occupied.get(ref);
  if (usedBy) throw new Error(`目标分支已被检出，请使用对应工作区：${usedBy}`);
  await git(cwd, ["show-ref", "--verify", "--", ref]);
  const { changed, untracked } = await readStatus(cwd);
  if (changed || untracked) throw new Error(checkoutBlockedByChanges);

  try {
    await git(cwd, ["switch", "--no-guess", "--no-overwrite-ignore", "--", ref.slice("refs/heads/".length)]);
    return null;
  } catch (error) {
    const current = await git(cwd, ["symbolic-ref", "-q", "HEAD"]).catch(() => "");
    if (current.trimEnd() !== ref) throw error;
    return `已切换分支，Git 返回：${(error as Error).message}`;
  }
}

const busy = new Set<string>();

export async function runBranchAction(cwd: string, action: BranchAction, isolated = false) {
  const directory = await git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const repository = await realpath(directory.replace(/\r?\n$/, ""));
  if (busy.has(repository)) throw new Error("此仓库已有 Git 操作正在进行，请稍后重试。");
  busy.add(repository);
  try {
    switch (action.kind) {
      case "create":
        await git(cwd, ["check-ref-format", `refs/heads/${action.name}`]);
        await git(cwd, ["branch", "--no-track", "--", action.name, action.from]);
        return { warning: null };
      case "switch":
        return { warning: await switchBranch(cwd, action.ref, isolated) };
      case "fetch":
        if (!(await git(cwd, ["remote"])).trim()) throw new Error("此仓库没有配置远端。");
        await git(cwd, ["fetch", "--all", "--atomic", "--no-prune", "--no-prune-tags",
          "--no-recurse-submodules", "--no-auto-maintenance"], { timeout: 25_000 });
        return { warning: null };
    }
  } finally {
    busy.delete(repository);
  }
}
