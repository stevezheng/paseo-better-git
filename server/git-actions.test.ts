import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { runGitAction } from "./git-actions.ts";
import type { GenerateText } from "./git-ai.ts";
import { actionPatch, readIndex } from "./git-index.ts";
import { activeMerge, inspectSync } from "./git-sync.ts";
import { git } from "./git.ts";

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
