import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { syncPlanSchema, type SyncPlan } from "../shared/git-actions.ts";
import { commitConfigArgs, commitTimeout, git, tagCommitFailure } from "./git.ts";
import { checkoutIdentity, optionalFile, readIndex, requireRevision } from "./git-index.ts";

const mergeRecord = "better-git-merge.json";
const remoteOptions = { timeout: 30_000 };

export async function syncTargets(cwd: string, branch: string | null) {
  const [remoteList, tracking] = await Promise.all([
    git(cwd, ["remote"]),
    branch && git(cwd, ["for-each-ref", "--format=%(upstream:remotename)%00%(upstream:remoteref)", "--",
      `refs/heads/${branch}`]),
  ]);
  const remotes = remoteList.trimEnd().split("\n").filter(Boolean);
  const [upstream, ref] = tracking ? tracking.trimEnd().split("\0") : [];
  return { remotes, upstream: upstream || null, ref: ref || null };
}

export async function inspectSync(cwd: string, kind: SyncPlan["kind"], chosenRemote?: string): Promise<SyncPlan> {
  const { branch, head } = await checkoutIdentity(cwd);
  if (!branch || !head) throw new Error("请在包含提交的本地分支上同步。");
  const { upstream, ref: upstreamRef, remotes } = await syncTargets(cwd, branch);
  const remote = upstream ?? chosenRemote ?? (remotes.length === 1 ? remotes[0] : undefined);
  if (!remote || !remotes.includes(remote) || (upstream && !upstreamRef)) {
    throw new Error(remotes.length ? "请选择可用的 Git 远端。" : "请先为此仓库配置 Git 远端。");
  }
  const ref = upstreamRef ?? `refs/heads/${branch}`;
  if (!ref.startsWith("refs/heads/")) throw new Error("同步目标必须是远端分支。");
  await git(cwd, ["check-ref-format", ref]);
  const result = await git(cwd, ["ls-remote", "--refs", "--", remote, ref], remoteOptions);
  const tip = result.split("\n").map((line) => line.split("\t")).find((fields) => fields[1] === ref)?.[0] ?? null;
  const firstPush = kind === "push" && !upstream;
  if (!tip && !firstPush) throw new Error(`远端分支 ${remote}/${ref.slice("refs/heads/".length)} 不存在。`);
  if (tip) {
    await git(cwd, ["fetch", "--no-tags", "--no-write-fetch-head", "--", remote, ref], remoteOptions);
  }
  const counts = await git(cwd, tip
    ? ["rev-list", "--left-right", "--count", `${head}...${tip}`]
    : ["rev-list", "--count", head]);
  const [ahead, behind = 0] = counts.trim().split(/\s+/).map(Number);
  return { kind, branch, head, remote, ref, tip, firstPush, ahead, behind };
}

export async function recheckSync(cwd: string, plan: SyncPlan) {
  const current = await inspectSync(cwd, plan.kind, plan.remote);
  if (current.head !== plan.head || current.branch !== plan.branch || current.tip !== plan.tip ||
    current.ref !== plan.ref || current.remote !== plan.remote || current.firstPush !== plan.firstPush) {
    throw new Error("本地或远端分支已变化，请重新查看同步预览。");
  }
  const identity = await checkoutIdentity(cwd);
  if (identity.head !== plan.head || identity.branch !== plan.branch) {
    throw new Error("当前分支已变化，请重新查看同步预览。");
  }
  return current;
}

async function pushBranch(cwd: string, plan: SyncPlan) {
  await git(cwd, ["push", "--porcelain", "--no-follow-tags", "--recurse-submodules=no",
    ...(plan.firstPush ? ["--set-upstream"] : []), "--", plan.remote, `refs/heads/${plan.branch}:${plan.ref}`], remoteOptions);
}

export async function executeSync(cwd: string, plan: SyncPlan) {
  const current = await recheckSync(cwd, plan);
  const index = await readIndex(cwd);
  if (index.head !== current.head || index.branch !== current.branch || index.busyGit) {
    throw new Error("当前分支已变化或正在进行其他 Git 操作。");
  }
  if (current.ahead && current.behind) return { plan: current };
  if (current.kind === "pull") {
    if (!current.behind) return { notice: "当前分支已是最新。" };
    if (index.files.length) throw new Error("请先提交或保留当前改动，再拉取远端分支。");
    await git(cwd, ["merge", "--ff-only", "--no-autostash", "--no-overwrite-ignore", "--", current.tip!]);
    return { notice: "已拉取远端更新。" };
  }
  if (current.behind) throw new Error("当前分支落后于远端。请先拉取再推送。");
  try {
    await pushBranch(cwd, current);
  } catch (error) {
    const output = error instanceof Error && "stdout" in error ? String(error.stdout) : "";
    if (/\[rejected\]\s+\((fetch first|non-fast-forward)\)/.test(output)) {
      return { plan: await inspectSync(cwd, "push", current.remote), notice: "远端已有更新，请重新确认同步。" };
    }
    throw error;
  }
  return { notice: "已推送当前分支。" };
}

export async function activeMerge(cwd: string, identity?: Awaited<ReturnType<typeof checkoutIdentity>>) {
  const { gitDir, branch, head } = identity ?? await checkoutIdentity(cwd);
  const entry = await optionalFile(join(gitDir, mergeRecord));
  if (!entry) return null;
  const tip = await optionalFile(join(gitDir, "MERGE_HEAD"));
  if (!tip) return null;
  const plan = syncPlanSchema.parse(JSON.parse(entry));
  return plan.branch === branch && plan.head === head && plan.tip === tip.trim() ? plan : null;
}

export async function startMerge(cwd: string, plan: SyncPlan) {
  const current = await recheckSync(cwd, plan);
  const index = await readIndex(cwd);
  if (index.head !== current.head || index.branch !== current.branch || index.busyGit || index.files.length) {
    throw new Error("请回到原分支，先提交或保留当前改动，再开始合并。");
  }
  if (!current.tip || !current.ahead || !current.behind) throw new Error("当前分支无需合并。");
  const savedAt = join(index.gitDir, mergeRecord);
  await writeFile(savedAt, JSON.stringify(current), { mode: 0o600 });
  try {
    await git(cwd, ["merge", "--no-commit", "--no-ff", "--no-autostash", "--no-overwrite-ignore",
      "-m", `合并 ${current.remote}/${current.ref.slice("refs/heads/".length)}`, "--", current.tip]);
  } catch (error) {
    if (await activeMerge(cwd)) return;
    await rm(savedAt, { force: true });
    throw error;
  }
}

export async function finishMerge(cwd: string, revision: string, finish: boolean, options?: { noVerify?: boolean }) {
  const index = await readIndex(cwd);
  requireRevision(index.revision, revision);
  const plan = await activeMerge(cwd, index);
  if (!plan) throw new Error("该合并已结束或当前分支已变化。");
  if (!finish) {
    await git(cwd, ["merge", "--abort"]);
    await rm(join(index.gitDir, mergeRecord), { force: true });
    return { notice: "已取消合并。" };
  }
  if (index.files.some((file) => file.conflict || file.unstaged)) {
    throw new Error("请先解决剩余冲突，并暂存所有准备合并的改动。");
  }
  await git(cwd, ["--no-optional-locks", "diff", "--cached", "--check"]);
  const commitArgs = [...commitConfigArgs, "commit", ...(options?.noVerify ? ["--no-verify"] : []), "--no-edit"];
  try {
    await git(cwd, commitArgs, { timeout: commitTimeout, preserveLocale: true });
  } catch (error) {
    await tagCommitFailure(cwd, error, options?.noVerify);
  }
  await rm(join(index.gitDir, mergeRecord), { force: true });
  if (plan.kind === "pull") return { notice: options?.noVerify ? "已跳过 Hook 并完成合并。" : "已完成合并。" };
  try {
    await pushBranch(cwd, plan);
    return { notice: options?.noVerify ? "已跳过 Hook 完成合并并推送。" : "已完成合并并推送。" };
  } catch (error) {
    throw new Error(`本地合并已提交，推送失败。${error instanceof Error ? error.message : String(error)}`);
  }
}
