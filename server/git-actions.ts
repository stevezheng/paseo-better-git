import { randomUUID } from "node:crypto";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  cancelCommitMessage, gitActionModelControls, gitActionModels, gitActionPatch, gitActionsState, workspaceGitAction,
  workspaceGitActionResult, type ActionResult, type GitAction, type SpeedOption,
} from "../shared/git-actions.ts";
import {
  actionModelControls, actionModels, analyzeCleanup, commitMessageCancelled, draftCommitMessage, resolveMergeFiles, textGenerator,
  type GenerateText, type ModelRunOptions,
} from "./git-ai.ts";
import { actionPatch, applyCleanup, changeStage, changeStagePaths, commitIndex, readIndex, stageAll, unstageAll } from "./git-index.ts";
import { activeMerge, executeSync, finishMerge, inspectSync, startMerge, syncTargets } from "./git-sync.ts";
import { hasExecutableCommitHooks, workspaceCheckout, type GitError } from "./git.ts";

const busyCheckouts = new Set<string>();

export async function runExclusiveGit<Result>(cwd: string, run: () => Promise<Result>) {
  if (busyCheckouts.has(cwd)) throw new Error("此工作区正在执行 Git 操作，请稍后重试。");
  busyCheckouts.add(cwd);
  try {
    return await run();
  } finally {
    busyCheckouts.delete(cwd);
  }
}

function modelRunOptions(action: { thinkingOptionId?: string; speed?: SpeedOption }): ModelRunOptions | undefined {
  if (!action.thinkingOptionId && !action.speed) return undefined;
  return {
    ...(action.thinkingOptionId ? { thinkingOptionId: action.thinkingOptionId } : {}),
    ...(action.speed ? { speed: action.speed } : {}),
  };
}

export async function runGitAction(
  cwd: string, action: GitAction, generate: GenerateText, signal?: AbortSignal,
): Promise<ActionResult> {
  switch (action.kind) {
    case "stage":
    case "unstage":
      await changeStage(cwd, action.path, action.kind === "stage", action.revision);
      return {};
    case "stage-paths":
    case "unstage-paths":
      await changeStagePaths(cwd, action.paths, action.kind === "stage-paths", action.revision);
      return {};
    case "stage-all":
      await stageAll(cwd, action.revision);
      return {};
    case "unstage-all":
      await unstageAll(cwd, action.revision);
      return {};
    case "analyze-cleanup":
      return analyzeCleanup(cwd, action.revision, action.model, generate, modelRunOptions(action));
    case "apply-cleanup":
      return applyCleanup(cwd, action.revision, action.unstagePaths, action.ignorePatterns);
    case "commit":
      await commitIndex(cwd, action.revision, action.message, { noVerify: action.noVerify });
      return { notice: action.noVerify ? "已跳过 Hook 并提交暂存的改动。" : "已提交暂存的改动。" };
    case "message":
      return draftCommitMessage(cwd, action.revision, action.model, generate,
        signal ? { ...modelRunOptions(action), signal } : modelRunOptions(action));
    case "inspect":
      return { plan: await inspectSync(cwd, action.operation, action.remote) };
    case "sync":
      return executeSync(cwd, action.plan);
    case "merge":
      await startMerge(cwd, action.plan);
      return resolveMergeFiles(cwd, action.model, generate, modelRunOptions(action));
    case "resolve":
      return resolveMergeFiles(cwd, action.model, generate, modelRunOptions(action));
    case "finish":
      return finishMerge(cwd, action.revision, true, { noVerify: action.noVerify });
    case "abort":
      return finishMerge(cwd, action.revision, false);
  }
}

type JobState =
  | { status: "pending" }
  | { status: "done"; result: ActionResult }
  | { status: "cancelled" }
  | { status: "error"; error: string; canRetryNoVerify?: boolean; timedOut?: boolean };

type Job = { workspaceId: string; state: JobState; controller?: AbortController };

export function registerGitActions(server: PluginServerContext) {
  const jobs = new Map<string, Job>();
  server.handle(gitActionsState, async ({ workspaceId }, { paseo }) => {
    const { cwd } = await workspaceCheckout(paseo, workspaceId);
    const { branch, head, gitDir, revision, files, busyGit } = await readIndex(cwd);
    const [{ remotes, upstream }, merge, hasCommitHooks] = await Promise.all([
      syncTargets(cwd, branch),
      activeMerge(cwd, { gitDir, branch, head }),
      hasExecutableCommitHooks(cwd),
    ]);
    return { branch, revision, files, busyGit, hasCommitHooks, remotes, upstream, merge };
  });
  server.handle(gitActionPatch, async ({ workspaceId, path, kind }, { paseo }) =>
    actionPatch((await workspaceCheckout(paseo, workspaceId)).cwd, path, kind));
  server.handle(gitActionModels, async ({ workspaceId }, { paseo }) =>
    actionModels(paseo, (await workspaceCheckout(paseo, workspaceId)).cwd));
  server.handle(gitActionModelControls, async ({ workspaceId, model }, { paseo }) =>
    actionModelControls(paseo, (await workspaceCheckout(paseo, workspaceId)).cwd, model));
  server.handle(workspaceGitAction, async ({ workspaceId, action }, { paseo }) => {
    const { cwd } = await workspaceCheckout(paseo, workspaceId);
    const id = randomUUID();
    const controller = action.kind === "message" ? new AbortController() : undefined;
    const signal = controller?.signal;
    const job: Job = { workspaceId, controller, state: { status: "pending" } };
    jobs.set(id, job);
    void runExclusiveGit(cwd, () => runGitAction(cwd, action, textGenerator(paseo, cwd), signal))
      .then(
        (result) => { job.state = signal?.aborted ? { status: "cancelled" } : { status: "done", result }; },
        (error: unknown) => {
          if (error === commitMessageCancelled) {
            job.state = { status: "cancelled" };
            return;
          }
          const gitError = error instanceof Error ? (error as GitError) : undefined;
          job.state = {
            status: "error",
            error: gitError ? gitError.message : String(error),
            ...(gitError?.canRetryNoVerify ? { canRetryNoVerify: true } : {}),
            ...(gitError?.timedOut ? { timedOut: true } : {}),
          };
        },
      )
      .finally(() => { setTimeout(() => jobs.delete(id), 300_000).unref(); });
    return { id };
  });
  server.handle(workspaceGitActionResult, ({ workspaceId, id }) => {
    const job = jobs.get(id);
    return job?.workspaceId === workspaceId ? job.state : { status: "error" as const, error: "操作记录已失效，请刷新查看 Git 状态。" };
  });
  server.handle(cancelCommitMessage, ({ workspaceId, id }) => {
    const job = jobs.get(id);
    if (job?.workspaceId !== workspaceId || !job.controller) {
      throw new Error("生成记录已失效，请刷新查看 Git 状态。");
    }
    if (job.state.status === "pending") job.controller.abort();
    return {};
  });
}
