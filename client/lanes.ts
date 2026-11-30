import type { Commit, GraphBoundary } from "../shared/git.ts";
import { advanceGraph, startGraph } from "../shared/git-topology.ts";

export type Lane = { column: number; color: number };
export type Edge = { from: number; to: number; color: number };
export function layoutGraph(commits: readonly Commit[], boundary?: GraphBoundary | null) {
  const state = startGraph(boundary);
  return commits.map((commit) => {
    const { incoming, pending, existing, column, color } = advanceGraph(state, commit);

    const through = incoming.flatMap((lane, from) =>
      lane.oid === commit.oid ? [] : [{
        from,
        to: pending.findIndex(({ oid }) => oid === lane.oid),
        color: lane.color,
      }],
    );
    const parents = commit.parents.map((parent) => {
      const to = pending.findIndex(({ oid }) => oid === parent);
      return { from: column, to, color: pending[to].color };
    });
    return {
      commit,
      dot: { column, color },
      through,
      parents,
      hasIncoming: existing >= 0,
      width: Math.max(column + 1, pending.length, incoming.length),
    };
  });
}

export type GraphRow = ReturnType<typeof layoutGraph>[number];
