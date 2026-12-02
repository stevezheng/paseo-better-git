import type { ChangedFile, Revisions } from "../shared/diff.ts";
import { git } from "./git.ts";
import { revisionDiffArgs } from "./patch.ts";
export { readPatch, readWorkingPatch } from "./patch.ts";

function parseNumstat(output: string) {
  const stats = new Map<string, { additions: number | null; deletions: number | null }>();
  const records = output.split("\0");
  for (let index = 0; index < records.length - 1;) {
    const entry = records[index++];
    if (!entry) continue;
    const firstTab = entry.indexOf("\t");
    const secondTab = firstTab >= 0 ? entry.indexOf("\t", firstTab + 1) : -1;
    if (firstTab < 0 || secondTab < 0) continue;
    const rawAdd = entry.slice(0, firstTab);
    const rawDel = entry.slice(firstTab + 1, secondTab);
    const inlinePath = entry.slice(secondTab + 1);
    let path = inlinePath;
    if (!inlinePath) {
      // Rename/copy entry in -z mode: "<add>\t<del>\t\0<old>\0<new>\0"
      index++; // skip previousPath
      path = records[index++] ?? "";
    }
    const additions = rawAdd === "-" ? null : Number.parseInt(rawAdd, 10);
    const deletions = rawDel === "-" ? null : Number.parseInt(rawDel, 10);
    if (path) {
      stats.set(path, {
        additions: Number.isNaN(additions) ? null : additions,
        deletions: Number.isNaN(deletions) ? null : deletions,
      });
    }
  }
  return stats;
}

export async function readChanges(cwd: string, revisions: Revisions) {
  const [output, numstatOutput, metadata] = await Promise.all([
    git(cwd, revisionDiffArgs(revisions, ["--name-status", "-z"])),
    git(cwd, revisionDiffArgs(revisions, ["--numstat", "-z"])).catch(() => ""),
    revisions.base ? null : git(cwd, [
      "show", "--no-patch", "--no-notes", "--no-show-signature", "--format=%P%x00%B", revisions.target, "--",
    ]),
  ]);
  const stats = parseNumstat(numstatOutput);
  const files: ChangedFile[] = [];
  const records = output.split("\0");
  for (let index = 0; index < records.length - 1;) {
    const status = records[index++];
    const renamed = status.startsWith("R") || status.startsWith("C");
    const previousPath = renamed ? records[index++] : null;
    const path = records[index++];
    const stat = stats.get(path);
    files.push({
      status,
      previousPath,
      path,
      additions: stat?.additions ?? null,
      deletions: stat?.deletions ?? null,
    });
  }
  const divider = metadata?.indexOf("\0") ?? -1;
  const parents = metadata?.slice(0, divider);
  return {
    files,
    message: metadata?.slice(divider + 1).trimEnd() ?? null,
    parents: parents ? parents.split(" ") : [],
  };
}

export async function readWorkingChanges(cwd: string) {
  const [statusOut, unstagedNumstat, stagedNumstat] = await Promise.all([
    git(cwd, [
      "--no-optional-locks", "status", "--porcelain=v2", "-z",
      "--untracked-files=all", "--ignore-submodules=none",
    ]),
    git(cwd, ["--no-optional-locks", "diff", "--no-ext-diff", "--no-textconv", "--no-color", "--numstat", "-z"]).catch(() => ""),
    git(cwd, ["--no-optional-locks", "diff", "--cached", "--no-ext-diff", "--no-textconv", "--no-color", "--numstat", "-z"]).catch(() => ""),
  ]);
  const unstagedStats = parseNumstat(unstagedNumstat);
  const stagedStats = parseNumstat(stagedNumstat);
  const files: ChangedFile[] = [];
  const records = statusOut.split("\0");
  for (let index = 0; index < records.length; index++) {
    const record = records[index];
    if (!record) continue;
    if (record.startsWith("? ")) {
      const path = record.slice(2);
      files.push({ status: "?", path, previousPath: null, additions: null, deletions: null, staged: false });
    } else if (record.startsWith("1 ")) {
      const xy = record.slice(2, 4);
      // Format: 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
      const parts = record.split(" ");
      const path = parts.slice(8).join(" ");
      const staged = xy[0] !== ".";
      const unstaged = xy[1] !== ".";
      const status = unstaged ? xy[1] : xy[0];
      const uStat = unstagedStats.get(path);
      const sStat = stagedStats.get(path);
      const additions = uStat || sStat
        ? (uStat?.additions === null || sStat?.additions === null ? null : (uStat?.additions ?? 0) + (sStat?.additions ?? 0))
        : null;
      const deletions = uStat || sStat
        ? (uStat?.deletions === null || sStat?.deletions === null ? null : (uStat?.deletions ?? 0) + (sStat?.deletions ?? 0))
        : null;
      files.push({ status, path, previousPath: null, additions, deletions, staged: staged && !unstaged });
    } else if (record.startsWith("2 ")) {
      const xy = record.slice(2, 4);
      // Format: 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>\0<origPath>
      const parts = record.split(" ");
      const path = parts.slice(9).join(" ");
      const previousPath = records[++index] ?? null;
      const staged = xy[0] !== ".";
      const unstaged = xy[1] !== ".";
      const status = unstaged ? xy[1] : xy[0];
      const stat = unstagedStats.get(path) ?? stagedStats.get(path);
      files.push({
        status,
        path,
        previousPath,
        additions: stat?.additions ?? null,
        deletions: stat?.deletions ?? null,
        staged: staged && !unstaged,
      });
    } else if (record.startsWith("u ")) {
      const parts = record.split(" ");
      const path = parts.slice(10).join(" ");
      files.push({ status: "U", path, previousPath: null, additions: null, deletions: null, staged: false });
    }
  }
  return { files };
}
