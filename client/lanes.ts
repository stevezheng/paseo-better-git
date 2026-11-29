import type { Commit } from "../shared/git.ts";

export type Lane = { column: number; color: number };
export type Edge = { from: number; to: number; color: number };
type Pending = { oid: string; color: number };

export function layoutGraph(commits: readonly Commit[]) {
  let pending: Pending[] = [];
  let nextColor = 0;
  return commits.map((commit) => {
    const incoming = pending;
    const existing = incoming.findIndex(({ oid }) => oid === commit.oid);
    const column = existing < 0 ? incoming.length : existing;
    const color = incoming[column]?.color ?? nextColor++;
    pending = incoming.filter(({ oid }) => oid !== commit.oid);

    for (const parent of commit.parents) {
      if (pending.some(({ oid }) => oid === parent)) continue;
      if (parent === commit.parents[0]) {
        pending.splice(column, 0, { oid: parent, color });
      } else {
        pending.push({ oid: parent, color: nextColor++ });
      }
    }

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
