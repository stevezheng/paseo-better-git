import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { filterCommits } from "../client/keyword.ts";
import { layoutGraph } from "../client/lanes.ts";
import { git } from "./git.ts";
import { readGraph } from "./history.ts";

test("scopes, read-only preview, and a stable graph spanning pages", async (context) => {
  const cwd = await mkdtemp(join(tmpdir(), "better-git-test-"));
  context.after(() => rm(cwd, { recursive: true, force: true }));
  const run = (args: string[]) => git(cwd, args).then((text) => text.trim());
  await run(["init", "-b", "main"]);
  await run(["config", "user.name", "Fixture Author"]);
  await run(["config", "user.email", "fixture@example.test"]);
  await writeFile(join(cwd, "tracked.txt"), "root");
  await run(["add", "."]);
  await run(["commit", "-m", "root"]);
  const root = await run(["rev-parse", "HEAD"]);
  const tree = await run(["rev-parse", "HEAD^{tree}"]);
  const commit = (subject: string, ...parents: string[]) =>
    run(["commit-tree", tree, ...parents.flatMap((parent) => ["-p", parent]), "-m", subject]);
  const merged = await commit("merged branch", root);
  const main = await commit("main branch", root);
  const merge = await commit("merge", main, merged);
  const newBlob = (await git(cwd, ["hash-object", "-w", "--stdin"], { stdin: "feature contents\n" })).trim();
  const featureTree = (await git(cwd, ["mktree"], { stdin: `100644 blob ${newBlob}\ttracked.txt\n` })).trim();
  const feature = await run(["commit-tree", featureTree, "-p", root, "-m", "Separate change", "-m", "Body search match."]);
  const remote = await commit("remote branch", root);
  const tagged = await commit("tagged commit", root);
  await run(["branch", "feature", feature]);
  await run(["update-ref", "refs/remotes/origin/remote", remote]);
  await run(["tag", "-a", "release", tagged, "-m", "release"]);
  await run(["remote", "add", "origin", "./unavailable-remote"]);
  let tip = merge;
  for (let index = 0; index < 500; index++) tip = await commit(`history ${index}`, tip);
  await run(["update-ref", "HEAD", tip]);
  await writeFile(join(cwd, "tracked.txt"), "changed");
  await writeFile(join(cwd, "untracked.txt"), "new");

  const current = await readGraph(cwd, { scope: "branch", preview: null, cursor: null });
  assert.equal(current.commits.length, 500);
  assert.equal(current.commits[0].oid, tip);
  assert.equal(current.snapshot?.branch, "main");
  assert.deepEqual([current.snapshot?.changed, current.snapshot?.untracked], [1, 1]);
  assert.equal(current.commits.at(-1)?.parents[0], merge);
  assert.ok(current.next);

  const nextTip = await commit("new while paginating", tip);
  await run(["update-ref", "HEAD", nextTip]);
  const next = await readGraph(cwd, { scope: "branch", preview: null, cursor: current.next });
  assert.equal(next.commits[0].oid, merge);
  assert.equal(next.next, null);
  const layout = layoutGraph([...current.commits, ...next.commits]);
  assert.deepEqual(layout[499].parents.map(({ to }) => to), [layout[500].dot.column]);
  assert.equal(layout[500].parents.length, 2);
  assert.equal(layout[500].hasIncoming, true);

  const local = await readGraph(cwd, { scope: "local", preview: null, cursor: null });
  assert.equal(local.snapshot?.head, nextTip);
  assert.ok(local.next?.tips.includes(feature));
  assert.ok(!local.next?.tips.includes(remote) && !local.next?.tips.includes(tagged));
  const all = await readGraph(cwd, { scope: "all", preview: null, cursor: null });
  assert.ok(all.next?.tips.includes(remote) && all.next?.tips.includes(tagged));
  const preview = await readGraph(cwd, { scope: "all", preview: "refs/heads/feature", cursor: null });
  assert.deepEqual(preview.commits.map(({ oid }) => oid), [feature, root]);
  assert.equal(await run(["rev-parse", "HEAD"]), nextTip);

  const refs = new Map([[feature, all.snapshot!.refs.filter(({ oid }) => oid === feature)]]);
  for (const keyword of ["separate change", "BODY SEARCH MATCH", feature.slice(0, 8), "feature"]) {
    assert.deepEqual(filterCommits(preview.commits, refs, keyword).map(({ oid }) => oid), [feature]);
  }
  assert.equal(filterCommits(preview.commits, refs, "fixture author").length, 2);
  assert.equal(filterCommits(current.commits, refs, "root").length, 0);
  const branchHistory = await readGraph(cwd, { scope: "branch", preview: null, cursor: null, path: "tracked.txt" });
  assert.deepEqual(branchHistory.commits.map(({ oid }) => oid), [root]);
  const localHistory = await readGraph(cwd, { scope: "local", preview: null, cursor: null, path: "tracked.txt" });
  assert.deepEqual(localHistory.commits.map(({ oid }) => oid), [feature, root]);
});
