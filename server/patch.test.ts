import assert from "node:assert/strict";
import { mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { git, gitPreview } from "./git.ts";
import { readPatch, readWorkingPatch } from "./patch.ts";

test("working previews inspect only the file prefix and preserve complete UTF-8 characters", async (context) => {
  const cwd = await mkdtemp(join(tmpdir(), "better-git-prefix-"));
  context.after(() => rm(cwd, { recursive: true, force: true }));
  const file = { path: "sample", status: "?", previousPath: null };
  const handle = await open(join(cwd, file.path), "w");
  await handle.truncate(128 * 1024 ** 2);
  await handle.close();
  assert.deepEqual(await readWorkingPatch(cwd, file), { text: "Binary file sample (untracked)", truncated: false });
  await writeFile(join(cwd, file.path), "x".repeat(149_999) + "好");
  const preview = await readWorkingPatch(cwd, file);
  assert.ok(preview.truncated);
  assert.ok(preview.text.endsWith("x"));
});

test("large committed patches stop at the display budget and Git failures propagate", async (context) => {
  const cwd = await mkdtemp(join(tmpdir(), "better-git-preview-"));
  context.after(() => rm(cwd, { recursive: true, force: true }));
  const file = { path: "sample", status: "A", previousPath: null };
  await git(cwd, ["init"]);
  await writeFile(join(cwd, file.path), "abcdefghijklmno\n".repeat(1_310_720));
  await git(cwd, ["add", "sample"]);
  await git(cwd, ["-c", "user.name=Fixture", "-c", "user.email=test@example.test", "commit", "-qm", "large"]);
  const preview = await readPatch(cwd, { base: null, target: "HEAD" }, file);
  assert.ok(preview.truncated);
  assert.equal(preview.text.split("\n").length, 2000);
  assert.ok(preview.text.endsWith("+abcdefghijklmno"));
  await assert.rejects(readPatch(cwd, { base: null, target: "missing" }, file), /missing/);
  const small = ["rev-parse", "--show-prefix"];
  assert.deepEqual(await gitPreview(cwd, small, 1), { text: "\n", truncated: false });
  assert.deepEqual(await gitPreview(cwd, small, 1, 1), { text: "", truncated: true });
});
