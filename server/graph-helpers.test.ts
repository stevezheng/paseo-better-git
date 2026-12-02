import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildFileTree,
  buildSideBySideRows,
  flattenFileTree,
  formatCommitDate,
  groupCommitRefs,
  parseUnifiedPatch,
  withAlpha,
} from "../client/graph-helpers.ts";
import type { GitRef } from "../shared/git.ts";

test("groupCommitRefs combines local and matching remote branches and prioritizes HEAD", () => {
  const oid = "a".repeat(40);
  const refs: GitRef[] = [
    { name: "refs/tags/v1.0.0", label: "v1.0.0", oid, kind: "tag", checkedOutAt: null },
    { name: "refs/remotes/origin/main", label: "origin/main", oid, kind: "remote", checkedOutAt: null },
    { name: "refs/remotes/origin/other", label: "origin/other", oid, kind: "remote", checkedOutAt: null },
    { name: "refs/heads/main", label: "main", oid, kind: "branch", checkedOutAt: null },
  ];

  const grouped = groupCommitRefs(refs, true, "main");
  assert.equal(grouped.length, 3);
  assert.equal(grouped[0].kind, "branch");
  assert.equal(grouped[0].label, "main");
  assert.equal(grouped[0].isHead, true);
  assert.deepEqual(grouped[0].remotes, ["origin"]);
  assert.equal(grouped[1].kind, "remote");
  assert.equal(grouped[1].label, "origin/other");
  assert.equal(grouped[2].kind, "tag");
  assert.equal(grouped[2].label, "v1.0.0");

  const detached = groupCommitRefs([], true, null);
  assert.equal(detached.length, 1);
  assert.equal(detached[0].kind, "detached-head");
  assert.equal(detached[0].isHead, true);
});

test("buildFileTree compacts single-child directories and flattens respecting collapsed state", () => {
  const files = [
    { status: "M", path: "src/components/ui/button.tsx", previousPath: null },
    { status: "A", path: "src/components/ui/modal.tsx", previousPath: null },
    { status: "D", path: "README.md", previousPath: null },
  ];
  const tree = buildFileTree(files);
  assert.equal(tree.length, 2);
  assert.equal(tree[0].type, "dir");
  assert.equal(tree[0].name, "src/components/ui");
  assert.equal(tree[0].fileCount, 2);
  assert.equal(tree[1].type, "file");
  assert.equal(tree[1].name, "README.md");

  const expanded = flattenFileTree(tree, new Set());
  assert.equal(expanded.length, 4);
  const collapsed = flattenFileTree(tree, new Set(["src/components/ui"]));
  assert.equal(collapsed.length, 2);
});

test("parseUnifiedPatch and buildSideBySideRows track line numbers and pair replacements", () => {
  const patch = [
    "diff --git a/a.ts b/a.ts",
    "index 1111111..2222222 100644",
    "--- a/a.ts",
    "+++ b/a.ts",
    "@@ -10,3 +10,4 @@ function demo() {",
    " const keep = 1;",
    "-const oldVal = 2;",
    "+const newVal = 2;",
    "+const extra = 3;",
    " return keep;",
  ].join("\n");

  const lines = parseUnifiedPatch(patch);
  const hunkIdx = lines.findIndex((line) => line.kind === "hunk");
  assert.ok(hunkIdx > 0);
  const body = lines.slice(hunkIdx + 1);
  assert.deepEqual(
    body.map((line) => [line.kind, line.oldLine, line.newLine, line.text]),
    [
      ["context", 10, 10, "const keep = 1;"],
      ["del", 11, null, "const oldVal = 2;"],
      ["add", null, 11, "const newVal = 2;"],
      ["add", null, 12, "const extra = 3;"],
      ["context", 12, 13, "return keep;"],
    ],
  );

  const split = buildSideBySideRows(lines);
  const pairs = split.filter((row) => row.kind === "pair");
  assert.equal(pairs.length, 4);
  assert.equal(pairs[1].left?.text, "const oldVal = 2;");
  assert.equal(pairs[1].right?.text, "const newVal = 2;");
  assert.equal(pairs[2].left, null);
  assert.equal(pairs[2].right?.text, "const extra = 3;");
});

test("withAlpha and formatCommitDate handle hex/rgb and relative dates", () => {
  assert.equal(withAlpha("#0085d9", 0.2), "rgba(0, 133, 217, 0.2)");
  assert.equal(withAlpha("rgb(10, 20, 30)", 0.5), "rgba(10, 20, 30, 0.5)");
  const now = new Date(2026, 10, 30, 18, 0, 0).getTime();
  const todayIso = new Date(2026, 10, 30, 14, 5, 0).toISOString();
  const yesterdayIso = new Date(2026, 10, 29, 9, 30, 0).toISOString();
  const olderYearIso = new Date(2024, 2, 15, 12, 0, 0).toISOString();
  assert.equal(formatCommitDate(todayIso, now), "今天 14:05");
  assert.equal(formatCommitDate(yesterdayIso, now), "昨天 09:30");
  assert.equal(formatCommitDate(olderYearIso, now), "2024-03-15");
});
