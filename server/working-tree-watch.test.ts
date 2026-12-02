import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { git } from "./git.ts";
import { actionPatch, readIndex } from "./git-index.ts";
import { watchWorkingTree } from "./working-tree-watch.ts";

for (const linked of [false, true]) {
  test(`notifies on saved files and Git metadata in a ${linked ? "linked worktree" : "main checkout"}`, {
    timeout: 15_000,
  }, async () => {
    const root = await mkdtemp(join(tmpdir(), "better-git-watch-"));
    const abort = new AbortController();
    let watching: Promise<void> | undefined;
    try {
      const main = join(root, "main");
      const cwd = linked ? join(root, "linked") : main;
      await git(root, ["init", "-b", "main", main]);
      await git(main, ["config", "user.name", "Watch Fixture"]);
      await git(main, ["config", "user.email", "watch@example.test"]);
      await writeFile(join(main, "tracked.txt"), "initial\n");
      await git(main, ["add", "tracked.txt"]);
      await git(main, ["commit", "-m", "initial"]);
      if (linked) await git(main, ["worktree", "add", "-b", "linked", cwd]);

      const events = new EventEmitter();
      let notifications = 0;
      const nextRefresh = (operation: string) => {
        const wait = new AbortController();
        const timer = setTimeout(() => wait.abort(), 4_000);
        return once(events, "refresh", { signal: wait.signal })
          .catch((error) => { throw new Error(`No refresh after ${operation}`, { cause: error }); })
          .finally(() => clearTimeout(timer));
      };
      const ready = nextRefresh("subscribing");
      watching = watchWorkingTree(cwd, abort.signal, async () => {
        notifications++;
        events.emit("refresh");
      }).catch((error) => { events.emit("error", error); });
      await ready;

      const firstWrite = nextRefresh("creating and modifying files");
      await writeFile(join(cwd, "tracked.txt"), "first\n");
      await writeFile(join(cwd, "new.txt"), "untracked\n");
      await firstWrite;
      assert.equal(notifications, 2);
      assert.deepEqual((await readIndex(cwd)).files.map(({ path }) => path), ["tracked.txt", "new.txt"]);

      const secondWrite = nextRefresh("replacing a tracked file");
      await writeFile(join(cwd, "tracked.tmp"), "second\n");
      await rename(join(cwd, "tracked.tmp"), join(cwd, "tracked.txt"));
      await secondWrite;
      assert.equal((await readIndex(cwd)).files.length, 2);
      assert.match((await actionPatch(cwd, "tracked.txt", "unstaged")).text, /\+second/);

      const staged = nextRefresh("staging");
      await git(cwd, ["add", "tracked.txt"]);
      await staged;
      assert.equal((await readIndex(cwd)).files[0].staged, "M");

      const unstaged = nextRefresh("unstaging");
      await git(cwd, ["restore", "--staged", "tracked.txt"]);
      await unstaged;
      assert.equal((await readIndex(cwd)).files[0].unstaged, "M");

      const deleted = nextRefresh("deleting a file");
      await rm(join(cwd, "new.txt"));
      await deleted;
      assert.equal((await readIndex(cwd)).files.length, 1);

      abort.abort();
      await watching;
      const stoppedAt = notifications;
      await writeFile(join(cwd, "tracked.txt"), "after closing\n");
      await delay(350);
      assert.equal(notifications, stoppedAt);
    } finally {
      abort.abort();
      await watching;
      await rm(root, { recursive: true, force: true });
    }
  });
}
