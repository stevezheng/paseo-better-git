import type { Commit, GitRef, GitSnapshot, HistoryInput } from "../shared/git.ts";
import { git } from "./git.ts";

const pageSize = 500;

async function readSnapshot(cwd: string): Promise<GitSnapshot> {
  const [status, refs] = await Promise.all([
    git(cwd, ["--no-optional-locks", "status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"]),
    git(cwd, [
      "for-each-ref", "--format=%(refname)%00%(objectname)%00%(*objectname)%00%(symref)",
      "refs/heads", "refs/remotes", "refs/tags",
    ]),
  ]);
  const snapshot: GitSnapshot = { branch: null, head: null, changed: 0, untracked: 0, refs: [] };
  const records = status.split("\0");
  for (let index = 0; index < records.length; index++) {
    const record = records[index];
    if (record.startsWith("# branch.oid ") && record !== "# branch.oid (initial)") {
      snapshot.head = record.slice("# branch.oid ".length);
    } else if (record.startsWith("# branch.head ") && record !== "# branch.head (detached)") {
      snapshot.branch = record.slice("# branch.head ".length);
    } else if (record.startsWith("? ")) {
      snapshot.untracked++;
    } else if (/^[12u] /.test(record)) {
      snapshot.changed++;
      if (record.startsWith("2 ")) index++;
    }
  }
  for (const line of refs.trimEnd().split("\n").filter(Boolean)) {
    const [name, object, peeled, symbolic] = line.split("\0");
    if (symbolic) continue;
    const [, namespace, ...parts] = name.split("/");
    const kind = namespace === "heads" ? "branch" : namespace === "remotes" ? "remote" : "tag";
    snapshot.refs.push({ name, label: parts.join("/"), oid: peeled || object, kind });
  }
  return snapshot;
}

function tipsFor(snapshot: GitSnapshot, { scope, preview }: HistoryInput) {
  const selected = preview && snapshot.refs.find((ref) => ref.name === preview && ref.kind !== "tag");
  if (selected) return [selected.oid];
  const refs = scope === "branch" ? [] : snapshot.refs.filter((ref: GitRef) =>
    scope === "all" || ref.kind === "branch",
  );
  return [...new Set([...(snapshot.head ? [snapshot.head] : []), ...refs.map((ref) => ref.oid)])];
}

export async function readGraph(cwd: string, input: HistoryInput) {
  const { cursor, path } = input;
  const snapshot = cursor ? null : await readSnapshot(cwd);
  const tips = cursor?.tips ?? tipsFor(snapshot!, input);
  const offset = cursor?.offset ?? 0;
  const commits: Commit[] = [];
  if (tips.length) {
    const output = await git(cwd, [
      "--literal-pathspecs", "log", "--topo-order", "--no-show-signature", "--no-notes", "--no-color",
      "-z", "--format=%H%x00%P%x00%s%x00%b%x00%an%x00%aI",
      `--max-count=${pageSize + 1}`, `--skip=${offset}`, "--stdin",
      ...(path ? ["--full-history", "--", path] : ["--"]),
    ], { stdin: `${tips.join("\n")}\n` });
    const fields = output.split("\0");
    for (let index = 0; index + 5 < fields.length; index += 6) {
      const [oid, parents, subject, body, author, date] = fields.slice(index, index + 6);
      commits.push({ oid, parents: parents ? parents.split(" ") : [], subject, body, author, date });
    }
  }
  return {
    snapshot,
    commits: commits.slice(0, pageSize),
    next: commits.length > pageSize ? { offset: offset + pageSize, tips } : null,
  };
}
