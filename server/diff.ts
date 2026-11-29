import type { ChangedFile, Revisions } from "../shared/diff.ts";
import { git } from "./git.ts";

function diff(cwd: string, { base, target }: Revisions, format: string[], paths: string[] = []) {
  const options = ["--no-ext-diff", "--no-textconv", "--no-color", "--no-relative", "--find-renames"];
  const args = base
    ? ["diff", ...options, ...format, base, target]
    : ["show", "--root", "--format=", "--diff-merges=first-parent", "--no-show-signature", "--no-notes",
      ...options, ...format, target];
  return git(cwd, ["--literal-pathspecs", ...args, "--", ...paths]);
}

export async function readChanges(cwd: string, revisions: Revisions) {
  const [output, metadata] = await Promise.all([
    diff(cwd, revisions, ["--name-status", "-z"]),
    revisions.base ? null : git(cwd, [
      "show", "--no-patch", "--no-notes", "--no-show-signature", "--format=%P%x00%B", revisions.target, "--",
    ]),
  ]);
  const files: ChangedFile[] = [];
  const records = output.split("\0");
  for (let index = 0; index < records.length - 1;) {
    const status = records[index++];
    const renamed = status.startsWith("R") || status.startsWith("C");
    const previousPath = renamed ? records[index++] : null;
    files.push({ status, previousPath, path: records[index++] });
  }
  const divider = metadata?.indexOf("\0") ?? -1;
  const parents = metadata?.slice(0, divider);
  return {
    files,
    message: metadata?.slice(divider + 1).trimEnd() ?? null,
    parents: parents ? parents.split(" ") : [],
  };
}

export async function readPatch(cwd: string, revisions: Revisions, { path, previousPath }: ChangedFile) {
  const output = await diff(cwd, revisions, ["--patch", "--src-prefix=a/", "--dst-prefix=b/"],
    previousPath ? [previousPath, path] : [path]);
  const limit = 150_000;
  const lines = output.slice(0, limit).split("\n");
  return {
    text: lines.slice(0, 2000).join("\n"),
    truncated: output.length > limit || lines.length > 2000,
  };
}
