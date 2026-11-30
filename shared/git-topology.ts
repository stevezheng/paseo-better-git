import type { Commit, GitSnapshot, GraphBoundary, Scope } from "./git.ts";

export function historyTips(snapshot: GitSnapshot, scope: Scope, preview: string | null) {
  const selected = preview && snapshot.refs.find((ref) => ref.name === preview && ref.kind !== "tag");
  if (selected) return [selected.oid];
  const refs = scope === "branch" ? [] : snapshot.refs.filter((ref) => scope === "all" || ref.kind === "branch");
  return [...new Set([...(snapshot.head ? [snapshot.head] : []), ...refs.map((ref) => ref.oid)])];
}

export function startGraph(boundary?: GraphBoundary | null): GraphBoundary {
  return { pending: boundary?.pending ?? [], nextColor: boundary?.nextColor ?? 0 };
}

export function advanceGraph(state: GraphBoundary, { oid, parents }: Pick<Commit, "oid" | "parents">) {
  const incoming = state.pending;
  const existing = incoming.findIndex((lane) => lane.oid === oid);
  const column = existing < 0 ? incoming.length : existing;
  const color = incoming[column]?.color ?? state.nextColor++;
  const pending = incoming.filter((lane) => lane.oid !== oid);
  for (const [index, parent] of parents.entries()) {
    if (pending.some((lane) => lane.oid === parent)) continue;
    if (index === 0) {
      pending.splice(column, 0, { oid: parent, color });
    } else {
      pending.push({ oid: parent, color: state.nextColor++ });
    }
  }
  state.pending = pending;
  return { incoming, pending, existing, column, color };
}
