import type { Commit, GitRef } from "../shared/git.ts";

export function filterCommits(commits: readonly Commit[], refs: ReadonlyMap<string, GitRef[]>, query: string) {
  const keyword = query.trim().toLowerCase();
  if (!keyword) return commits;
  return commits.filter((commit) => [
    commit.subject,
    commit.body,
    commit.author,
    commit.oid,
    ...(refs.get(commit.oid) ?? []).filter((ref) => ref.kind !== "tag").map((ref) => ref.label),
  ].some((value) => value.toLowerCase().includes(keyword)));
}
