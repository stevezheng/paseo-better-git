import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runBranchAction } from "./branch-actions.ts";
import { git } from "./git.ts";
import { readGraph } from "./history.ts";

test("branch creation preserves HEAD and switching checks the real worktree", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "better-git-branches-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, "repo");
  await git(root, ["init", "-b", "main", cwd]);
  const run = (args: string[]) => git(cwd, args).then((value) => value.trim());
  await run(["config", "user.name", "Fixture Author"]);
  await run(["config", "user.email", "fixture@example.test"]);
  await writeFile(join(cwd, ".gitignore"), "ignored.txt\n");
  await run(["add", "-A"]);
  await run(["commit", "-m", "initial"]);
  const initial = await run(["rev-parse", "HEAD"]);
  await run(["commit", "--allow-empty", "-m", "later"]);
  const latest = await run(["rev-parse", "HEAD"]);
  await runBranchAction(cwd, { kind: "create", name: "old", from: initial });
  assert.equal(await run(["rev-parse", "refs/heads/old"]), initial);
  assert.equal(await run(["rev-parse", "HEAD"]), latest);
  await assert.rejects(runBranchAction(cwd, { kind: "create", name: "old", from: latest }), /already exists/);
  assert.equal(await run(["rev-parse", "refs/heads/old"]), initial);

  const toOld = { kind: "switch", ref: "refs/heads/old" } as const;
  const untracked = join(cwd, "untracked.txt");
  await writeFile(untracked, "keep me");
  await assert.rejects(runBranchAction(cwd, toOld), /未提交改动/);
  assert.equal(await readFile(untracked, "utf8"), "keep me");
  await rm(untracked);
  await writeFile(join(cwd, ".gitignore"), "ignored.txt\nextra.txt\n");
  await assert.rejects(runBranchAction(cwd, toOld), /未提交改动/);
  assert.equal(await run(["rev-parse", "HEAD"]), latest);
  await writeFile(join(cwd, ".gitignore"), "ignored.txt\n");

  const linked = join(root, "occupied");
  await run(["worktree", "add", "-b", "occupied", linked, "HEAD"]);
  await assert.rejects(runBranchAction(linked, toOld), /主检出目录/);
  await assert.rejects(runBranchAction(cwd, toOld, true), /主检出目录/);
  await assert.rejects(runBranchAction(cwd, { kind: "switch", ref: "refs/heads/occupied" }), /使用对应工作区/);
  assert.equal(await run(["symbolic-ref", "--short", "HEAD"]), "main");
  assert.equal((await git(linked, ["symbolic-ref", "--short", "HEAD"])).trim(), "occupied");

  await runBranchAction(cwd, toOld);
  assert.equal(await run(["symbolic-ref", "--short", "HEAD"]), "old");
  assert.equal(await run(["rev-parse", "HEAD"]), initial);

  await run(["switch", "-c", "tracks-ignored"]);
  await writeFile(join(cwd, "ignored.txt"), "tracked contents");
  await run(["add", "-f", "ignored.txt"]);
  await run(["commit", "-m", "track ignored file"]);
  await runBranchAction(cwd, toOld);
  await writeFile(join(cwd, "ignored.txt"), "local ignored contents");
  await assert.rejects(runBranchAction(cwd, { kind: "switch", ref: "refs/heads/tracks-ignored" }), /would be overwritten/);
  assert.equal(await run(["symbolic-ref", "--short", "HEAD"]), "old");
  assert.equal(await readFile(join(cwd, "ignored.txt"), "utf8"), "local ignored contents");
});

test("fetch updates remote references and a failed fetch keeps the current branch", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "better-git-fetch-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, "repo");
  const remote = join(root, "origin.git");
  await git(root, ["init", "-b", "main", cwd]);
  await git(root, ["init", "--bare", remote]);
  const run = (args: string[]) => git(cwd, args).then((value) => value.trim());
  await run(["config", "user.name", "Fixture Author"]);
  await run(["config", "user.email", "fixture@example.test"]);
  await run(["commit", "--allow-empty", "-m", "fetch fixture"]);
  const head = await run(["rev-parse", "HEAD"]);
  await run(["push", remote, "HEAD:refs/heads/from-remote"]);
  await run(["remote", "add", "origin", remote]);
  const graph = () => readGraph(cwd, { scope: "all", preview: null, cursor: null });
  const remoteRef = "refs/remotes/origin/from-remote";
  assert.equal((await graph()).snapshot?.refs.some(({ name }) => name === remoteRef), false);
  await runBranchAction(cwd, { kind: "fetch" });
  assert.equal((await graph()).snapshot?.refs.find(({ name }) => name === remoteRef)?.oid, head);
  await run(["remote", "set-url", "origin", join(root, "missing.git")]);
  await assert.rejects(runBranchAction(cwd, { kind: "fetch" }), /does not appear to be a git repository/);
  assert.equal((await graph()).snapshot?.refs.find(({ name }) => name === remoteRef)?.oid, head);
  assert.equal(await run(["rev-parse", "HEAD"]), head);
});
