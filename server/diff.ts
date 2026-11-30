import type { ChangedFile, Revisions } from "../shared/diff.ts";
import { git } from "./git.ts";
import { revisionDiffArgs } from "./patch.ts";
export { readPatch, readWorkingPatch } from "./patch.ts";

export async function readChanges(cwd: string, revisions: Revisions) {
  const [output, metadata] = await Promise.all([
    git(cwd, revisionDiffArgs(revisions, ["--name-status", "-z"])),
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
