import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";
import { filterCommits } from "../client/keyword.ts";
import { layoutGraph } from "../client/lanes.ts";
import { historyTips } from "../shared/git-topology.ts";
import { getNextHistoryPage, historyPageSize, historyWindowPages, historyWindowSize } from "../shared/history-limits.ts";
import { git } from "./git.ts";
import { readBodyMatches, readGraph, readSnapshot } from "./history.ts";

test("the client stops appending at five pages and releases the previous window", async (context) => {
  const cache = new QueryClient();
  context.after(() => cache.clear());
  const optionsFor = (offset: number) => ({
    queryKey: ["history-test", offset],
    initialPageParam: offset,
    queryFn: async ({ pageParam }: { pageParam: number }) => ({ next: pageParam + historyPageSize }),
    getNextPageParam: getNextHistoryPage,
    staleTime: Infinity,
    gcTime: 0,
  });
  const first = optionsFor(0);
  const observer = new InfiniteQueryObserver(cache, first);
  const unsubscribe = observer.subscribe(() => {});
  context.after(unsubscribe);
  const loaded = await observer.refetch();
  assert.equal(loaded.data?.pages.length, 1);
  for (let page = 1; page < historyWindowPages; page++) await observer.fetchNextPage();
  const full = await observer.fetchNextPage();
  assert.equal(full.data?.pages.length, historyWindowPages);
  assert.equal(full.hasNextPage, false);
  assert.equal(full.data?.pages.at(-1)?.next, historyWindowSize);

  const older = optionsFor(historyWindowSize);
  observer.setOptions(older);
  const next = await observer.refetch();
  assert.deepEqual(next.data?.pageParams, [historyWindowSize]);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  assert.equal(cache.getQueryData(first.queryKey), undefined);
});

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
  const sideTip = await commit("side tip", merged);
  const main = await commit("main branch", root);
  const merge = await commit("merge", main, sideTip);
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
  for (let index = 0; index < historyWindowSize - 1; index++) tip = await commit(`history ${index}`, tip);
  await run(["update-ref", "HEAD", tip]);
  await writeFile(join(cwd, "tracked.txt"), "changed");
  await writeFile(join(cwd, "untracked.txt"), "new");

  const snapshot = await readSnapshot(cwd);
  const tips = historyTips(snapshot, "branch", null);
  const current = await readGraph(cwd, { tips, offset: 0, withBoundary: true });
  assert.equal(current.commits.length, historyPageSize);
  assert.equal(current.commits[0].oid, tip);
  assert.equal(snapshot.branch, "main");
  assert.deepEqual([snapshot.changed, snapshot.untracked], [1, 1]);
  assert.equal(current.next, historyPageSize);
  assert.equal("body" in current.commits[0], false);

  const nextTip = await commit("new while paginating", tip);
  await run(["update-ref", "HEAD", nextTip]);
  const pages = [current];
  for (let page = 1; page < historyWindowPages; page++) {
    const offset = pages.at(-1)?.next;
    assert.ok(offset);
    pages.push(await readGraph(cwd, { tips, offset, withBoundary: false }));
  }
  const recentCommits = pages.flatMap((page) => page.commits);
  assert.equal(new Set(recentCommits.map(({ oid }) => oid)).size, historyWindowSize);
  assert.equal(recentCommits.at(-1)?.oid, merge);
  const offset = pages.at(-1)?.next;
  assert.equal(offset, historyWindowSize);
  const older = await readGraph(cwd, { tips, offset, withBoundary: true });
  assert.equal(older.next, null);
  assert.ok(older.boundary);
  assert.equal(older.boundary.pending.length, 2);
  const layout = layoutGraph([...recentCommits, ...older.commits]);
  assert.deepEqual(layoutGraph(older.commits, older.boundary), layout.slice(historyWindowSize));
  assert.equal(layout[historyWindowSize].hasIncoming, true);
  const back = await readGraph(cwd, { tips, offset: 0, withBoundary: true });
  assert.deepEqual(back, current);

  const refreshed = await readSnapshot(cwd);
  const localTips = historyTips(refreshed, "local", null);
  assert.equal(refreshed.head, nextTip);
  assert.ok(localTips.includes(feature));
  assert.ok(!localTips.includes(remote) && !localTips.includes(tagged));
  const allTips = historyTips(refreshed, "all", null);
  assert.ok(allTips.includes(remote) && allTips.includes(tagged));
  const preview = await readGraph(cwd, {
    tips: historyTips(refreshed, "all", "refs/heads/feature"), offset: 0, withBoundary: true,
  });
  assert.deepEqual(preview.commits.map(({ oid }) => oid), [feature, root]);
  assert.equal(await run(["rev-parse", "HEAD"]), nextTip);

  const refs = new Map([[feature, refreshed.refs.filter(({ oid }) => oid === feature)]]);
  for (const keyword of ["separate change", feature.slice(0, 8), "feature"]) {
    assert.deepEqual(filterCommits(preview.commits, refs, keyword).map(({ oid }) => oid), [feature]);
  }
  assert.equal(filterCommits(preview.commits, refs, "fixture author").length, 2);
  assert.equal(filterCommits(current.commits, refs, "root").length, 0);
  assert.deepEqual(await readBodyMatches(cwd, [feature, root], "BODY SEARCH MATCH"), [feature]);
  assert.deepEqual(await readBodyMatches(cwd, [root], "BODY SEARCH MATCH"), []);
  const branchHistory = await readGraph(cwd, { tips, offset: 0, withBoundary: true, path: "tracked.txt" });
  assert.deepEqual(branchHistory.commits.map(({ oid }) => oid), [root]);
  const localHistory = await readGraph(cwd, { tips: localTips, offset: 0, withBoundary: true, path: "tracked.txt" });
  assert.deepEqual(localHistory.commits.map(({ oid }) => oid), [feature, root]);
});
