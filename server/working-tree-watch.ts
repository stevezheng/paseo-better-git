import { watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import { git } from "./git.ts";

const settleMs = 300;
const metadataFiles = /^(?:index|HEAD|packed-refs|config(?:\.worktree)?|MERGE_HEAD|CHERRY_PICK_HEAD|REVERT_HEAD|rebase-apply|rebase-merge|sequencer)$/;

export async function watchWorkingTree(
  cwd: string,
  signal: AbortSignal,
  notify: () => Promise<void>,
) {
  const [gitDir, commonDir] = await Promise.all([
    git(cwd, ["rev-parse", "--absolute-git-dir"]),
    git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
  ]).then((paths) => paths.map((path) => path.replace(/\r?\n$/, "")));
  if (signal.aborted) return;

  const watchers: FSWatcher[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop = () => {};
  let closed = false;

  try {
    await new Promise<void>((resolve, reject) => {
      let dirty = true;
      let sending = false;
      stop = resolve;
      signal.addEventListener("abort", stop, { once: true });

      function schedule() {
        dirty = true;
        if (!closed && !sending && timer === undefined) timer = setTimeout(flush, settleMs);
      }

      function flush() {
        timer = undefined;
        if (closed || signal.aborted) return;
        dirty = false;
        sending = true;
        void notify().then(() => {
          sending = false;
          if (dirty) schedule();
        }, reject);
      }

      function addWatcher(
        directory: string,
        recursive: boolean,
        relevant: (filename: string) => boolean,
        optional = false,
      ) {
        try {
          const watcher = watch(directory, { recursive }, (_event, filename) => {
            if (filename === null || relevant(filename)) schedule();
          });
          watchers.push(watcher);
          watcher.on("error", reject);
        } catch (error) {
          if (!optional || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
      }

      addWatcher(cwd, true, (filename) => !/^\.git(?:[/\\]|$)/.test(filename));
      for (const directory of new Set([gitDir, commonDir])) {
        addWatcher(directory, false, (filename) => metadataFiles.test(filename));
      }
      for (const name of ["refs", "reftable"]) {
        addWatcher(join(commonDir, name), true, () => true, true);
      }
      flush();
    });
  } finally {
    closed = true;
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
    for (const watcher of watchers) watcher.close();
  }
}
