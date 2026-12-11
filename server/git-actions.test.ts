import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { PluginRpcContract } from "@getpaseo/plugin";
import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import {
  actionErrorTitle, formatRpcErrorMessage, isMissingWorkspaceDirectoryError, summarizeActionError,
} from "../client/action-error.ts";
import { actionModelSettings, cancelCommitMessage, workspaceGitAction, workspaceGitActionResult } from "../shared/git-actions.ts";
import { registerGitActions, runGitAction } from "./git-actions.ts";
import {
  actionModelControls, actionModels, textGenerator, type GenerateText, type GitPaseo,
} from "./git-ai.ts";
import { actionPatch, commitIndex, readIndex, readRevisionState } from "./git-index.ts";
import { activeMerge, inspectSync } from "./git-sync.ts";
import {
  formatGitFailure, git, gitEnvironment, gitPreview, hasExecutableCommitHooks, workspaceCheckout, type GitError,
} from "./git.ts";

async function fixture(context: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "better-git-actions-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, "local");
  const remote = join(root, "remote.git");
  const peer = join(root, "peer");
  await git(root, ["init", "-b", "main", cwd]);
  await git(root, ["init", "--bare", "-b", "main", remote]);
  const setAuthor = async (directory: string) => {
    await git(directory, ["config", "user.name", "Fixture Author"]);
    await git(directory, ["config", "user.email", "fixture@example.test"]);
  };
  await setAuthor(cwd);
  await git(cwd, ["remote", "add", "origin", remote]);
  return { root, cwd, remote, peer, setAuthor };
}

const noModel: GenerateText = () => Promise.reject(new Error("unexpected model call"));

test("commits the reviewed index and keeps unstaged edits", async (context) => {
  const { cwd } = await fixture(context);
  const path = "literal[1].txt";
  const file = join(cwd, path);
  await writeFile(file, "staged\n");
  const run = (action: Parameters<typeof runGitAction>[1], model: GenerateText = noModel) => runGitAction(cwd, action, model);
  const index = () => readIndex(cwd);
  const empty = await index();
  await run({ kind: "stage", path, revision: empty.revision });
  const staged = await index();
  await assert.rejects(run({ kind: "commit", revision: empty.revision, message: "stale" }), /已变化/);
  await run({ kind: "unstage", path, revision: staged.revision });
  assert.equal((await index()).files[0].unstaged, "?");
  await run({ kind: "stage", path, revision: (await index()).revision });
  await writeFile(file, "extra unstaged\n");

  const mixed = await index();
  assert.deepEqual(mixed.files, [{ path, conflict: false, staged: "A", unstaged: "M" }]);
  assert.match((await actionPatch(cwd, path, "staged")).text, /\+staged/);
  assert.match((await actionPatch(cwd, path, "unstaged")).text, /\+extra unstaged/);
  const draft = await run({ kind: "message", model: "test/model", revision: mixed.revision }, async (model, _, data, schema) => {
    assert.equal(model, "test/model");
    assert.match(data, /\+staged/);
    assert.doesNotMatch(data, /extra unstaged/);
    return schema.parse({ message: "feat: 添加测试文本" });
  });
  await run({ kind: "commit", revision: mixed.revision, message: draft.message! });
  assert.equal(await git(cwd, ["show", `HEAD:${path}`]), "staged\n");
  assert.equal(await readFile(file, "utf8"), "extra unstaged\n");
});

test("stages all changes for an AI draft when the index is empty", async (context) => {
  const { cwd } = await fixture(context);
  await writeFile(join(cwd, ".gitignore"), "ignored.txt\n");
  await writeFile(join(cwd, "modified.txt"), "before\n");
  await writeFile(join(cwd, "deleted.txt"), "remove this\n");
  await git(cwd, ["add", "--all"]);
  await git(cwd, ["commit", "-m", "initial"]);
  await writeFile(join(cwd, "modified.txt"), "updated\n");
  await rm(join(cwd, "deleted.txt"));
  await writeFile(join(cwd, "untracked.txt"), "new file\n");
  await writeFile(join(cwd, "ignored.txt"), "ignored file\n");

  const before = await readIndex(cwd);
  const draft = await runGitAction(cwd, { kind: "message", model: "test/model", revision: before.revision },
    async (_model, _instruction, data, schema) => {
      const { paths, diff } = JSON.parse(data);
      assert.deepEqual(paths, [
        { path: "deleted.txt", staged: "D" },
        { path: "modified.txt", staged: "M" },
        { path: "untracked.txt", staged: "A" },
      ]);
      assert.match(diff, /-remove this/);
      assert.match(diff, /\+updated/);
      assert.match(diff, /\+new file/);
      return schema.parse({ message: "feat: 更新测试文件" });
    });
  const reviewed = await readIndex(cwd);
  assert.equal(reviewed.head, before.head);
  assert.ok(reviewed.files.every((file) => file.staged && !file.unstaged));
  await runGitAction(cwd, { kind: "commit", revision: reviewed.revision, message: draft.message! }, noModel);
  assert.equal(await git(cwd, ["show", "-s", "--format=%s", "HEAD"]), "feat: 更新测试文件\n");
  assert.deepEqual((await readIndex(cwd)).files, []);
});

test("returns the first complete commit draft while the agent is still running", { timeout: 3_000 }, async (context) => {
  const { cwd } = await fixture(context);
  await writeFile(join(cwd, "note.txt"), "hello\n");
  const model = "grok/magpie-grok-4.7-build-fast";
  const message = "feat: 添加说明";
  const reply = "```json\n" + JSON.stringify({ message }) + "\n```";
  let reads = 0;
  let archived = false;
  const paseo = {
    providers: {
      waitForReady: async () => ({ entries: [{
        provider: "grok",
        status: "ready",
        models: [{ id: "magpie-grok-4.7-build-fast", label: "Grok" }],
      }] }),
    },
    agents: {
      create: async () => ({
        waitForFinish: () => new Promise(() => {}),
        timeline: {
          refetch: async () => ({
            entries: [
              { item: { type: "reasoning", text: '{"message":"不应使用这条推理"}' } },
              { item: { type: "assistant_message", text: ++reads === 1 ? '{"message":' : reply } },
              { item: { type: "tool_call" } },
            ],
          }),
        },
        archive: async () => { archived = true; },
      }),
    },
  } as unknown as GitPaseo;

  const draft = await runGitAction(cwd, { kind: "message", model, revision: (await readIndex(cwd)).revision },
    textGenerator(paseo, cwd));
  assert.deepEqual(draft, { message });
  assert.equal(archived, true);
});

test("cancels only the requested commit draft and allows another generation", { timeout: 5_000 }, async (context) => {
  const { cwd } = await fixture(context);
  await writeFile(join(cwd, "note.txt"), "hello\n");
  let enterWait!: () => void;
  const waiting = new Promise<void>((resolve) => { enterWait = resolve; });
  const generated = { status: "idle", lastMessage: JSON.stringify({ message: "feat: 添加说明" }) };
  let finishFirst!: (result: typeof generated) => void;
  const firstResult = new Promise<typeof generated>((resolve) => { finishFirst = resolve; });
  let created = 0;
  let archived = 0;
  const paseo = {
    workspaces: { ref: () => ({ refresh: async () => ({ projectKind: "git", workspaceDirectory: cwd }) }) },
    providers: {
      waitForReady: async () => ({ entries: [{
        provider: "test",
        status: "ready",
        models: [{ id: "model", label: "Test" }],
      }] }),
    },
    agents: {
      create: async () => {
        const first = ++created === 1;
        return {
          waitForFinish: async () => {
            if (!first) return generated;
            enterWait();
            return firstResult;
          },
          timeline: { refetch: async () => ({ entries: [] }) },
          archive: async () => { archived++; },
        };
      },
    },
  };
  type Handler = (input: unknown, context: { paseo: typeof paseo }) => unknown;
  const handlers = new Map<string, Handler>();
  registerGitActions({
    handle: (contract: PluginRpcContract, handler: Handler) => handlers.set(contract.name, handler),
  } as unknown as PluginServerContext);
  const call = async <Input extends z.ZodType, Output extends z.ZodType>(
    contract: PluginRpcContract<Input, Output>, input: z.output<Input>,
  ): Promise<z.output<Output>> => contract.output.parse(
    await handlers.get(contract.name)!(contract.input.parse(input), { paseo }),
  );
  const workspaceId = "workspace";
  const start = async () => call(workspaceGitAction, {
    workspaceId,
    action: { kind: "message", model: "test/model", revision: (await readIndex(cwd)).revision },
  });
  const waitForJob = async (id: string) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const state = await call(workspaceGitActionResult, { workspaceId, id });
      if (state.status !== "pending") return state;
      await delay(10);
    }
    assert.fail("Git job did not finish");
  };

  const { id } = await start();
  await waiting;
  await assert.rejects(call(cancelCommitMessage, { workspaceId: "other", id }), /生成记录已失效/);
  assert.deepEqual(await call(workspaceGitActionResult, { workspaceId, id }), { status: "pending" });
  await call(cancelCommitMessage, { workspaceId, id });
  assert.deepEqual(await waitForJob(id), { status: "cancelled" });
  assert.equal(archived, 1);
  assert.equal((await readIndex(cwd)).files[0].staged, "A");

  finishFirst(generated);
  assert.deepEqual(await waitForJob((await start()).id), { status: "done", result: { message: "feat: 添加说明" } });
  assert.deepEqual(await call(workspaceGitActionResult, { workspaceId, id }), { status: "cancelled" });
  assert.equal(archived, 2);
});

test("previews first push, fast-forwards, and requires review before pushing a resolved merge", async (context) => {
  const { root, cwd, remote, peer, setAuthor } = await fixture(context);
  const path = "merge.txt";
  const run = (action: Parameters<typeof runGitAction>[1], model: GenerateText = noModel) => runGitAction(cwd, action, model);
  const commit = async (directory: string, text: string) => {
    await writeFile(join(directory, path), `${text}\n`);
    await git(directory, ["add", "--", path]);
    await git(directory, ["commit", "-m", text]);
    return (await git(directory, ["rev-parse", "HEAD"])).trim();
  };

  const initial = await commit(cwd, "base");
  const first = await inspectSync(cwd, "push", "origin");
  assert.equal(first.firstPush, true);
  assert.equal(first.tip, null);
  await run({ kind: "sync", plan: first });
  assert.equal((await git(cwd, ["rev-parse", "@{upstream}"])).trim(), initial);
  await git(root, ["clone", remote, peer]);
  await setAuthor(peer);
  const fastForward = await commit(peer, "fast-forward");
  await git(peer, ["push"]);
  await run({ kind: "sync", plan: await inspectSync(cwd, "pull") });
  assert.equal((await readIndex(cwd)).head, fastForward);

  const ours = await commit(cwd, "ours");
  const theirs = await commit(peer, "theirs");
  await git(peer, ["push"]);
  const plan = await inspectSync(cwd, "push");
  assert.deepEqual([plan.ahead, plan.behind], [1, 1]);
  assert.deepEqual((await run({ kind: "sync", plan })).plan, plan);
  await writeFile(join(cwd, "local.txt"), "keep\n");
  await assert.rejects(run({ kind: "merge", plan, model: "test/model" }), /当前改动/);
  await rm(join(cwd, "local.txt"));
  await assert.rejects(run({ kind: "merge", plan, model: "test/model" }), /unexpected model call/);
  assert.deepEqual(await activeMerge(cwd), plan);
  assert.equal((await readIndex(cwd)).files[0].conflict, true);
  await assert.rejects(run({ kind: "finish", revision: (await readIndex(cwd)).revision }), /剩余冲突/);
  await assert.rejects(run({ kind: "resolve", model: "test/model" }, async (_, __, ___, schema) =>
    schema.parse({ files: [{ path: "unrelated.txt", content: "bad\n" }] })), /不符合合并要求/);
  await run({ kind: "abort", revision: (await readIndex(cwd)).revision });
  assert.equal(await activeMerge(cwd), null);
  assert.equal(await readFile(join(cwd, path), "utf8"), "ours\n");

  const result = await run({ kind: "merge", plan, model: "test/model" }, async (model, _, data, schema) => {
    assert.equal(model, "test/model");
    assert.match(data, /"ours":"ours\\n","theirs":"theirs\\n"/);
    return schema.parse({ files: [{ path, content: "ours and theirs\n" }] });
  });
  assert.match(result.notice!, /检查通过/);
  const reviewed = await readIndex(cwd);
  assert.equal(reviewed.head, ours);
  assert.equal(reviewed.files.some((file) => file.conflict), false);
  assert.equal((await git(remote, ["rev-parse", "main"])).trim(), theirs);
  assert.match((await actionPatch(cwd, path, "staged")).text, /\+ours and theirs/);

  await run({ kind: "finish", revision: reviewed.revision });
  assert.equal(await git(cwd, ["show", "HEAD:merge.txt"]), "ours and theirs\n");
  assert.equal((await git(cwd, ["show", "-s", "--format=%P"])).trim(), `${ours} ${theirs}`);
  assert.equal((await git(remote, ["rev-parse", "main"])).trim(), (await readIndex(cwd)).head);
  assert.equal(await activeMerge(cwd), null);
});

test("supports batch staging, directory staging, cleanup analysis, and .gitignore application", async (context) => {
  const { cwd } = await fixture(context);
  const run = (action: Parameters<typeof runGitAction>[1], model: GenerateText = noModel) => runGitAction(cwd, action, model);

  await mkdir(join(cwd, "src"), { recursive: true });
  await writeFile(join(cwd, ".gitignore"), "existing-ignore.log");
  await writeFile(join(cwd, "src/app.ts"), "export const v = 1;\n");
  await git(cwd, ["add", "--all"]);
  await git(cwd, ["commit", "-m", "initial"]);

  await mkdir(join(cwd, "dist"), { recursive: true });
  await mkdir(join(cwd, ".scratch"), { recursive: true });
  await writeFile(join(cwd, "src/app.ts"), "export const v = 2;\n");
  await writeFile(join(cwd, "src/feature.ts"), "export const f = true;\n");
  await writeFile(join(cwd, ".env.local"), "SECRET=123\n");
  await writeFile(join(cwd, "dist/bundle.js"), "console.log(1);\n");
  await writeFile(join(cwd, ".scratch/note.md"), "temp note\n");
  await writeFile(join(cwd, "debug-check.mjs"), "console.log('debug');\n");

  // stage-paths (directory/subset)
  await run({ kind: "stage-paths", paths: ["src/app.ts", "src/feature.ts"], revision: (await readIndex(cwd)).revision });
  let current = await readIndex(cwd);
  assert.deepEqual(
    current.files.filter((file) => file.staged).map((file) => file.path).sort(),
    ["src/app.ts", "src/feature.ts"],
  );

  // stage-all
  await run({ kind: "stage-all", revision: current.revision });
  current = await readIndex(cwd);
  assert.equal(current.files.every((file) => Boolean(file.staged)), true);

  // analyze-cleanup: rules catch .env.local, dist/bundle.js, .scratch/note.md; AI catches debug-check.mjs & src/app.ts (tracked)
  const analysis = await run(
    { kind: "analyze-cleanup", model: "test/model", revision: current.revision },
    async (_model, _instruction, data, schema) => {
      const payload = JSON.parse(data);
      assert.ok(payload.alreadyFlagged.includes(".env.local"));
      assert.ok(payload.alreadyFlagged.includes("dist/bundle.js"));
      assert.ok(payload.alreadyFlagged.includes(".scratch/note.md"));
      assert.ok(payload.files.some((entry: { path: string }) => entry.path === "debug-check.mjs"));
      return schema.parse({
        summary: "发现本地密钥、构建产物和临时调试脚本。",
        items: [
          {
            path: "debug-check.mjs",
            pattern: "debug-check.mjs",
            category: "temp",
            confidence: "high",
            reason: "根目录临时调试脚本",
            suggestedAction: "gitignore",
          },
          {
            // Tracked file: server must downgrade gitignore to unstage and strip pattern
            path: "src/app.ts",
            pattern: "src/app.ts",
            category: "unrelated",
            confidence: "medium",
            reason: "疑似无关改动",
            suggestedAction: "gitignore",
          },
          {
            // Hallucinated path: server must drop it
            path: "does-not-exist.txt",
            category: "temp",
            confidence: "high",
            reason: "不存在",
            suggestedAction: "unstage",
          },
        ],
      });
    },
  );

  const suggestions = analysis.cleanup!.suggestions;
  assert.equal(suggestions.some((item) => item.path === "does-not-exist.txt"), false);
  const envItem = suggestions.find((item) => item.path === ".env.local");
  assert.equal(envItem?.source, "rule");
  assert.equal(envItem?.suggestedAction, "gitignore");
  const distItem = suggestions.find((item) => item.path === "dist/bundle.js");
  assert.equal(distItem?.pattern, "dist/");
  const debugItem = suggestions.find((item) => item.path === "debug-check.mjs");
  assert.equal(debugItem?.source, "ai");
  assert.equal(debugItem?.suggestedAction, "gitignore");
  const trackedItem = suggestions.find((item) => item.path === "src/app.ts");
  assert.equal(trackedItem?.untracked, false);
  assert.equal(trackedItem?.suggestedAction, "unstage");
  assert.equal(trackedItem?.pattern, undefined);

  // apply-cleanup: unstage + append deduplicated patterns to .gitignore
  const applied = await run({
    kind: "apply-cleanup",
    revision: current.revision,
    unstagePaths: [".env.local", "dist/bundle.js", ".scratch/note.md", "debug-check.mjs", "src/app.ts"],
    ignorePatterns: ["existing-ignore.log", ".env.local", "dist/", ".scratch/", "debug-check.mjs"],
  });
  assert.match(applied.notice!, /已取消暂存 5 个文件/);
  assert.match(applied.notice!, /已写入 4 条规则到 \.gitignore/);

  const gitignoreText = await readFile(join(cwd, ".gitignore"), "utf8");
  assert.equal(
    gitignoreText,
    "existing-ignore.log\n.env.local\ndist/\n.scratch/\ndebug-check.mjs\n",
  );
  // Files remain safely on disk while ignored by git status
  assert.equal(await readFile(join(cwd, ".env.local"), "utf8"), "SECRET=123\n");
  const afterCleanup = await readIndex(cwd);
  assert.equal(afterCleanup.files.some((file) => file.path === ".env.local"), false);
  assert.equal(afterCleanup.files.some((file) => file.path === "dist/bundle.js"), false);
  assert.equal(afterCleanup.files.some((file) => file.path === "debug-check.mjs"), false);
  assert.deepEqual(
    afterCleanup.files.filter((file) => file.staged).map((file) => file.path),
    ["src/feature.ts"],
  );
  assert.equal(afterCleanup.files.find((file) => file.path === "src/app.ts")?.unstaged, "M");

  // unstage-all
  await run({ kind: "unstage-all", revision: afterCleanup.revision });
  assert.equal((await readIndex(cwd)).files.some((file) => file.staged), false);
});

test("exposes thinking options, speed controls, migrates v1 settings, and forwards run options", async (context) => {
  const { cwd } = await fixture(context);
  await writeFile(join(cwd, "note.txt"), "hello\n");
  await git(cwd, ["add", "--", "note.txt"]);
  const index = await readIndex(cwd);

  // Settings v1 -> v2 migration preserves previously stored host model IDs
  const migrated = await actionModelSettings.migrate?.({ hosts: { hostA: "codex/gpt-6-luna" } }, 1);
  assert.deepEqual(actionModelSettings.schema.parse(migrated), {
    hosts: { hostA: { model: "codex/gpt-6-luna" } },
  });

  // runGitAction forwards thinkingOptionId and speed into GenerateText
  let receivedOptions: unknown;
  await runGitAction(
    cwd,
    {
      kind: "message",
      revision: index.revision,
      model: "codex/gpt-6-luna",
      thinkingOptionId: "low",
      speed: { key: "service_tier", value: "priority" },
    },
    async (_model, _instruction, _data, schema, options) => {
      receivedOptions = options;
      return schema.parse({ message: "feat: 添加示例文件" });
    },
  );
  assert.deepEqual(receivedOptions, {
    thinkingOptionId: "low",
    speed: { key: "service_tier", value: "priority" },
    acceptFirstDraft: true,
  });

  // actionModels, actionModelControls, and textGenerator integration with mock Paseo
  const createdConfigs: Record<string, unknown>[] = [];
  const mockPaseo = {
    providers: {
      waitForReady: async () => ({
        entries: [
          {
            provider: "codex",
            status: "ready",
            models: [
              {
                id: "gpt-6-luna",
                label: "GPT-6-Luna",
                thinkingOptions: [
                  { id: "low", label: "Low" },
                  { id: "high", label: "High", isDefault: true },
                ],
                defaultThinkingOptionId: "high",
              },
            ],
          },
          {
            provider: "claude",
            status: "ready",
            models: [
              {
                id: "claude-opus",
                label: "Claude Opus",
                thinkingOptions: [{ id: "medium", label: "Medium" }],
              },
            ],
          },
        ],
      }),
      listControls: async ({ provider }: { provider: string }) => {
        if (provider === "codex/gpt-6-luna") {
          return {
            controls: [
              {
                type: "select",
                key: "service_tier",
                label: "Speed",
                defaultValue: "default",
                choices: [
                  { value: "default", label: "Normal" },
                  { value: "flex", label: "Flex" },
                  { value: "priority", label: "Fast" },
                ],
              },
              { type: "toggle", key: "plan_mode", label: "Plan", defaultValue: false },
            ],
            options: { service_tier: "default", plan_mode: false },
          };
        }
        if (provider === "claude/claude-opus") {
          return {
            controls: [{ type: "toggle", key: "fast_mode", label: "Fast", defaultValue: false }],
            options: { fast_mode: true },
          };
        }
        return { controls: [], options: {} };
      },
    },
    agents: {
      create: async (request: { config: Record<string, unknown> }) => {
        createdConfigs.push(request.config);
        return {
          waitForFinish: async () => ({ status: "idle", lastMessage: JSON.stringify({ message: "ok" }) }),
          archive: async () => ({ archivedAt: new Date().toISOString() }),
        };
      },
    },
  } as unknown as GitPaseo;

  const models = await actionModels(mockPaseo, cwd);
  assert.equal(models[0].defaultThinkingOptionId, "high");
  assert.deepEqual(models[0].thinkingOptions.map((o) => o.id), ["low", "high"]);

  const codexControls = await actionModelControls(mockPaseo, cwd, "codex/gpt-6-luna");
  assert.equal(codexControls.speedControl?.type, "select");
  assert.deepEqual(codexControls.defaultSpeed, { key: "service_tier", value: "default" });

  const claudeControls = await actionModelControls(mockPaseo, cwd, "claude/claude-opus");
  assert.equal(claudeControls.speedControl?.type, "toggle");
  assert.deepEqual(claudeControls.defaultSpeed, { key: "fast_mode", value: true });

  const generate = textGenerator(mockPaseo, cwd);
  const schema = z.object({ message: z.string() });
  await generate("codex/gpt-6-luna", "test", "{}", schema, {
    thinkingOptionId: "low",
    speed: { key: "service_tier", value: "priority" },
  });
  assert.equal(createdConfigs[0].thinkingOptionId, "low");
  assert.deepEqual(createdConfigs[0].options, {
    sandbox_mode: "read-only",
    approval_policy: "never",
    web_search: "disabled",
    service_tier: "priority",
  });

  // Unsupported thinkingOptionId and incompatible speed key are dropped safely
  await generate("claude/claude-opus", "test", "{}", schema, {
    thinkingOptionId: "ultra",
    speed: { key: "service_tier", value: "priority" },
  });
  assert.equal("thinkingOptionId" in createdConfigs[1], false);
  assert.equal("options" in createdConfigs[1], false);
});

test("commit surfaces hook stdout failures and timeout duration", { timeout: 5_000 }, async (context) => {
  const { cwd } = await fixture(context);
  const hooksDir = join(cwd, ".githooks");
  await mkdir(hooksDir, { recursive: true });
  await git(cwd, ["config", "core.hooksPath", ".githooks"]);

  const file = join(cwd, "note.txt");
  await writeFile(file, "hello\n");
  const initial = await readIndex(cwd);
  assert.equal((await readRevisionState(cwd)).revision, initial.revision);
  await assert.rejects(commitIndex(cwd, initial.revision, "empty"), /暂存改动/);

  await git(cwd, ["add", "note.txt"]);
  const staged = await readIndex(cwd);
  assert.equal((await readRevisionState(cwd)).revision, staged.revision);

  const hook = join(hooksDir, "pre-commit");
  await writeFile(hook, "#!/bin/sh\necho 'Secret scan: 1 finding(s)'\nexit 1\n");
  await chmod(hook, 0o755);
  await assert.rejects(commitIndex(cwd, staged.revision, "feat: add note"), /Secret scan: 1 finding\(s\)/);

  await writeFile(hook, "#!/bin/sh\necho 'running slow hook'\nsleep 2\n");
  await chmod(hook, 0o755);
  await assert.rejects(
    commitIndex(cwd, staged.revision, "feat: add note", { timeout: 300 }),
    /Git 操作超时（已超过 1 秒）。[\s\S]*running slow hook/,
  );

  await writeFile(hook, "#!/bin/sh\nsleep 0.1\n");
  await chmod(hook, 0o755);
  await commitIndex(cwd, staged.revision, "feat: add note", { timeout: 3_000 });
  assert.equal(await git(cwd, ["show", "-s", "--format=%s", "HEAD"]), "feat: add note\n");
});

test("commit hooks preserve locale, mark retryable hook failures, and allow --no-verify", { timeout: 5_000 }, async (context) => {
  const { cwd } = await fixture(context);
  assert.equal(await hasExecutableCommitHooks(cwd), false);

  const hooksDir = join(cwd, ".githooks");
  await mkdir(hooksDir, { recursive: true });
  await git(cwd, ["config", "core.hooksPath", ".githooks"]);
  const hook = join(hooksDir, "pre-commit");
  await writeFile(hook, "#!/bin/sh\nexit 0\n");
  // Not executable yet
  assert.equal(await hasExecutableCommitHooks(cwd), false);
  await chmod(hook, 0o755);
  assert.equal(await hasExecutableCommitHooks(cwd), true);

  // Verify default gitEnvironment sets LC_ALL=C while preserveLocale keeps process locale
  assert.equal(gitEnvironment().LC_ALL, "C");
  assert.equal(gitEnvironment({ preserveLocale: true }).LC_ALL, process.env.LC_ALL);

  // Verify pre-commit hook does not get forced LC_ALL=C and outputs clean error tagged canRetryNoVerify
  await writeFile(join(cwd, "a.txt"), "hello\n");
  await git(cwd, ["add", "a.txt"]);
  const staged = await readIndex(cwd);
  await writeFile(
    hook,
    "#!/bin/sh\nprintf '\\033[31m$ pytest -q\\033[0m\\n' >&2\necho \"LC_ALL=${LC_ALL:-unset}\"\necho 'FAILED test_sample.py::test_demo'\nexit 1\n",
  );
  await chmod(hook, 0o755);

  let caught: GitError | undefined;
  try {
    await commitIndex(cwd, staged.revision, "feat: test hook");
  } catch (error) {
    caught = error as GitError;
  }
  assert.ok(caught);
  assert.equal(caught.canRetryNoVerify, true);
  assert.match(caught.message, /\$ pytest -q/);
  assert.doesNotMatch(caught.message, /\u001B\[/);
  assert.match(caught.message, /FAILED test_sample\.py::test_demo/);
  if (process.env.LC_ALL !== "C") {
    assert.doesNotMatch(caught.message, /LC_ALL=C\b/);
  }

  // Bypassing hook with noVerify succeeds
  const result = await runGitAction(
    cwd,
    { kind: "commit", revision: staged.revision, message: "feat: bypass hook", noVerify: true },
    noModel,
  );
  assert.equal(result.notice, "已跳过 Hook 并提交暂存的改动。");
  assert.equal(await git(cwd, ["show", "-s", "--format=%s", "HEAD"]), "feat: bypass hook\n");
});

test("formatGitFailure combines stdout/stderr and summarizeActionError surfaces trailing failure", () => {
  const err = Object.assign(new Error("Command failed"), { killed: false });
  const combined = formatGitFailure(err, "FAILED tests/test_web.py::test_copy\n1 failed", "\u001B[33m$ pytest -q\u001B[0m", 20_000);
  assert.equal(combined, "$ pytest -q\n\nFAILED tests/test_web.py::test_copy\n1 failed");

  const huge = `${"A".repeat(4_000)}\n${"B".repeat(16_000)}\nFINAL_ERROR_LINE`;
  const truncated = formatGitFailure(err, "", huge, 20_000);
  assert.match(truncated, /已省略中间/);
  assert.ok(truncated.startsWith("A".repeat(100)));
  assert.ok(truncated.endsWith("FINAL_ERROR_LINE"));

  const shortSummary = summarizeActionError("暂存区或当前分支已变化，请刷新后重新确认。");
  assert.equal(shortSummary.isLong, false);
  assert.equal(shortSummary.preview, "暂存区或当前分支已变化，请刷新后重新确认。");

  const longHookLog = [
    `$ /Users/dev/project/.venv/bin/python -m pytest ${"tests/test_a.py ".repeat(40)}-q`,
    ".....",
    "FAILED tests/test_web.py::test_publish",
    "E AssertionError: expected 200",
    "1 failed, 12 passed in 3.20s",
  ].join("\n");
  const longSummary = summarizeActionError(longHookLog);
  assert.equal(longSummary.isLong, true);
  assert.match(longSummary.preview, /FAILED tests\/test_web\.py::test_publish/);
  assert.doesNotMatch(longSummary.preview, /\/Users\/dev\/project/);

  const timeoutSummary = summarizeActionError(`Git 操作超时（已超过 120 秒）。\n${longHookLog}`);
  assert.equal(timeoutSummary.headline, "Git 操作超时（已超过 120 秒）。");
  assert.equal(timeoutSummary.isLong, true);
  assert.match(timeoutSummary.preview, /1 failed, 12 passed/);

  assert.equal(actionErrorTitle("commit", { canRetryNoVerify: true }), "提交被 Git Hook 拦截");
  assert.equal(actionErrorTitle("commit", { timedOut: true }), "提交超时");
  assert.equal(actionErrorTitle("finish", { canRetryNoVerify: true }), "合并提交被 Git Hook 拦截");
});

test("workspaceCheckout and git helpers turn missing directory ENOENT into clear Chinese errors", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "better-git-missing-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const missingDir = join(root, "removed-worktree");

  const mockPaseo = (workspaceKind: "worktree" | "local_checkout") => ({
    workspaces: {
      ref: () => ({
        refresh: async () => ({
          projectKind: "git",
          workspaceDirectory: missingDir,
          workspaceKind,
        }),
      }),
    },
  }) as unknown as PluginHandlerContext["paseo"];

  await assert.rejects(
    workspaceCheckout(mockPaseo("worktree"), "wks_missing"),
    new RegExp(`工作区目录不存在（该 worktree 目录可能已被删除或清理）：${missingDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
  );
  await assert.rejects(
    workspaceCheckout(mockPaseo("local_checkout"), "wks_missing"),
    /工作区目录不存在（该工作区目录可能已被移动或删除）/,
  );

  await assert.rejects(git(missingDir, ["status"]), /工作区目录不存在（可能已被删除或清理）/);
  await assert.rejects(gitPreview(missingDir, ["status"], 1024), /工作区目录不存在（可能已被删除或清理）/);

  const enoent = Object.assign(new Error("spawn git ENOENT"), { code: "ENOENT" as const, killed: false });
  assert.equal(
    formatGitFailure(enoent, "", "", 20_000, { cwd: missingDir, cwdExists: false }),
    `工作区目录不存在（可能已被删除或清理）：${missingDir}`,
  );
  assert.equal(
    formatGitFailure(enoent, "", "", 20_000, { cwd: root, cwdExists: true }),
    "未找到 git 可执行文件，请检查 Git 是否已安装并位于 PATH 中。",
  );

  const wrappedRpcError = new Error(
    `Request failed: 工作区目录不存在（该 worktree 目录可能已被删除或清理）：${missingDir} requestType=plugin.rpc.invoke.request code=handler_error`,
  );
  assert.equal(
    formatRpcErrorMessage(wrappedRpcError),
    `工作区目录不存在（该 worktree 目录可能已被删除或清理）：${missingDir}`,
  );
  assert.equal(isMissingWorkspaceDirectoryError(wrappedRpcError), true);
  assert.equal(isMissingWorkspaceDirectoryError(new Error("Request failed: 网络超时 requestType=plugin.rpc.invoke.request code=handler_error")), false);
  assert.equal(
    formatRpcErrorMessage(Object.assign(new Error("raw"), { userMessage: "Request failed: 自定义错误" })),
    "自定义错误",
  );
});
