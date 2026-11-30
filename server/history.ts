import type { Commit, GitSnapshot, HistoryInput } from "../shared/git.ts";
import { advanceGraph, startGraph } from "../shared/git-topology.ts";
import { historyPageSize } from "../shared/history-limits.ts";
import { git, gitOutputLimit, gitRecords, readStatus, readWorktrees } from "./git.ts";

const logOptions = ["--no-show-signature", "--no-notes", "--no-color", "--no-patch", "-z"];

export async function readSnapshot(cwd: string): Promise<GitSnapshot> {
  const [status, refs, { mainCheckout, occupied }] = await Promise.all([
    readStatus(cwd),
    git(cwd, [
      "for-each-ref", "--format=%(refname)%00%(objectname)%00%(*objectname)%00%(symref)",
      "refs/heads", "refs/remotes", "refs/tags",
    ]),
    readWorktrees(cwd),
  ]);
  const snapshot: GitSnapshot = { ...status, mainCheckout, refs: [] };
  for (const line of refs.trimEnd().split("\n").filter(Boolean)) {
    const [name, object, peeled, symbolic] = line.split("\0");
    if (symbolic) continue;
    const [, namespace, ...parts] = name.split("/");
    const kind = namespace === "heads" ? "branch" : namespace === "remotes" ? "remote" : "tag";
    snapshot.refs.push({ name, label: parts.join("/"), oid: peeled || object, kind, checkedOutAt: occupied.get(name) ?? null });
  }
  return snapshot;
}

export async function readGraph(cwd: string, { tips, offset, withBoundary, path }: HistoryInput) {
  const prefixSize = withBoundary && !path ? offset : 0;
  const boundary = prefixSize ? startGraph() : null;
  const commits: Commit[] = [];
  if (tips.length) {
    const records = gitRecords(cwd, [
      "--literal-pathspecs", "log", "--topo-order", ...logOptions, "--format=%H%x00%P%x00%s%x00%an%x00%aI",
      `--max-count=${prefixSize + historyPageSize + 1}`, `--skip=${offset - prefixSize}`, "--stdin",
      ...(path ? ["--full-history", "--", path] : ["--"]),
    ], 5, `${tips.join("\n")}\n`);
    let remaining = prefixSize;
    let pageBytes = 0;
    for await (const [oid, parentIds, subject, author, date] of records) {
      const parents = parentIds ? parentIds.split(" ") : [];
      if (boundary && remaining > 0) {
        advanceGraph(boundary, { oid, parents });
        remaining--;
      } else {
        pageBytes += oid.length + parentIds.length + Buffer.byteLength(subject) + Buffer.byteLength(author) + date.length;
        if (pageBytes > gitOutputLimit) throw new Error("提交摘要超出分页大小限制。");
        commits.push({ oid, parents, subject, author, date });
      }
    }
  }
  const next = commits.length > historyPageSize ? offset + historyPageSize : null;
  if (next !== null) commits.pop();
  return { boundary, commits, next };
}

export async function readBodyMatches(cwd: string, oids: string[], keyword: string) {
  const needle = keyword.trim().toLowerCase();
  if (!oids.length || !needle) return [];
  const records = gitRecords(cwd, [
    "log", "--no-walk=unsorted", ...logOptions, "--format=%H%x00%b", "--stdin", "--",
  ], 2, `${oids.join("\n")}\n`);
  const matches: string[] = [];
  for await (const [oid, body] of records) {
    if (body.toLowerCase().includes(needle)) matches.push(oid);
  }
  return matches;
}
