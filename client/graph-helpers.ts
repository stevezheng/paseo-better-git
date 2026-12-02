import type { ChangedFile } from "../shared/diff.ts";
import type { GitRef } from "../shared/git.ts";

/** Classic VS Code Git Graph high-contrast 10-color branch palette. */
export const graphPalette = [
  "#0085d9", // Blue
  "#d9008f", // Magenta
  "#00b86b", // Emerald
  "#d98500", // Amber
  "#a347e5", // Purple
  "#e03e3e", // Crimson
  "#00b5b8", // Teal
  "#e158c8", // Pink
  "#78b800", // Lime
  "#dc5b23", // Orange
] as const;

export function laneColor(index: number): string {
  const safe = ((index % graphPalette.length) + graphPalette.length) % graphPalette.length;
  return graphPalette[safe];
}

/** Converts a #rrggbb / #rgb / rgb(...) color string into an rgba(...) string with the requested alpha. */
export function withAlpha(color: string, alpha: number): string {
  const trimmed = color.trim();
  if (trimmed.startsWith("#")) {
    const hex = trimmed.slice(1);
    if (hex.length === 3) {
      const r = Number.parseInt(hex[0] + hex[0], 16);
      const g = Number.parseInt(hex[1] + hex[1], 16);
      const b = Number.parseInt(hex[2] + hex[2], 16);
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  const rgbMatch = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(trimmed);
  if (rgbMatch) {
    return `rgba(${rgbMatch[1]}, ${rgbMatch[2]}, ${rgbMatch[3]}, ${alpha})`;
  }
  return trimmed;
}

export type RefPill = {
  id: string;
  kind: "branch" | "remote" | "tag" | "detached-head";
  label: string;
  remotes: string[];
  isHead: boolean;
  primaryRef: GitRef | null;
};

/**
 * Groups refs on a commit just like VS Code Git Graph:
 * - Local branch `main` + remote `origin/main` on the same commit combine into one pill (`main | origin`).
 * - HEAD branch sorts first.
 * - Standalone remote branches and tags follow cleanly.
 */
export function groupCommitRefs(
  refs: readonly GitRef[],
  isHeadCommit: boolean,
  currentBranch: string | null | undefined,
): RefPill[] {
  const locals = refs.filter((ref) => ref.kind === "branch");
  const remotes = refs.filter((ref) => ref.kind === "remote");
  const tags = refs.filter((ref) => ref.kind === "tag");

  const consumedRemotes = new Set<string>();
  const pills: RefPill[] = [];
  let headMatched = false;

  for (const local of locals) {
    const isHead = Boolean(isHeadCommit && currentBranch && local.label === currentBranch);
    if (isHead) headMatched = true;
    const matchedRemotes: string[] = [];
    for (const remote of remotes) {
      const slash = remote.label.indexOf("/");
      if (slash > 0 && remote.label.slice(slash + 1) === local.label) {
        matchedRemotes.push(remote.label.slice(0, slash));
        consumedRemotes.add(remote.name);
      }
    }
    pills.push({
      id: local.name,
      kind: "branch",
      label: local.label,
      remotes: matchedRemotes,
      isHead,
      primaryRef: local,
    });
  }

  for (const remote of remotes) {
    if (consumedRemotes.has(remote.name)) continue;
    pills.push({
      id: remote.name,
      kind: "remote",
      label: remote.label,
      remotes: [],
      isHead: false,
      primaryRef: remote,
    });
  }

  for (const tag of tags) {
    pills.push({
      id: tag.name,
      kind: "tag",
      label: tag.label,
      remotes: [],
      isHead: false,
      primaryRef: tag,
    });
  }

  if (isHeadCommit && !headMatched) {
    pills.unshift({
      id: "__HEAD__",
      kind: "detached-head",
      label: "HEAD",
      remotes: [],
      isHead: true,
      primaryRef: null,
    });
  }

  pills.sort((a, b) => {
    if (a.isHead !== b.isHead) return a.isHead ? -1 : 1;
    const rank = { "detached-head": 0, branch: 1, remote: 2, tag: 3 } as const;
    return rank[a.kind] - rank[b.kind];
  });

  return pills;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function formatCommitDate(isoString: string, nowMs = Date.now()): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString.slice(0, 10);
  const now = new Date(nowMs);
  const sameYear = date.getFullYear() === now.getFullYear();
  const hhmm = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfDate) / 86_400_000);
  if (dayDiff === 0) return `今天 ${hhmm}`;
  if (dayDiff === 1) return `昨天 ${hhmm}`;
  if (sameYear) return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${hhmm}`;
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function formatFullDate(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

export type FileTreeDirNode<T extends { path: string } = ChangedFile> = {
  type: "dir";
  name: string;
  path: string;
  children: FileTreeNode<T>[];
  fileCount: number;
};

export type FileTreeFileNode<T extends { path: string } = ChangedFile> = {
  type: "file";
  name: string;
  path: string;
  file: T;
};

export type FileTreeNode<T extends { path: string } = ChangedFile> = FileTreeDirNode<T> | FileTreeFileNode<T>;

/** Builds a VS Code-style compacted collapsible directory tree from a flat file list. */
export function buildFileTree<T extends { path: string } = ChangedFile>(files: readonly T[]): FileTreeNode<T>[] {
  type MutableDir = {
    name: string;
    path: string;
    dirs: Map<string, MutableDir>;
    files: FileTreeFileNode<T>[];
  };
  const root: MutableDir = { name: "", path: "", dirs: new Map(), files: [] };

  for (const file of files) {
    const parts = file.path.split("/");
    let current = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      const nextPath = current.path ? `${current.path}/${seg}` : seg;
      let child = current.dirs.get(seg);
      if (!child) {
        child = { name: seg, path: nextPath, dirs: new Map(), files: [] };
        current.dirs.set(seg, child);
      }
      current = child;
    }
    current.files.push({
      type: "file",
      name: parts[parts.length - 1] ?? file.path,
      path: file.path,
      file,
    });
  }

  function finalize(dir: MutableDir): FileTreeNode<T>[] {
    const dirNodes: FileTreeDirNode<T>[] = [];
    for (const child of dir.dirs.values()) {
      let compact = child;
      let compactName = child.name;
      while (compact.files.length === 0 && compact.dirs.size === 1) {
        const only = [...compact.dirs.values()][0];
        compactName = `${compactName}/${only.name}`;
        compact = only;
      }
      const children = finalize(compact);
      const fileCount = children.reduce(
        (sum, node) => sum + (node.type === "file" ? 1 : node.fileCount),
        0,
      );
      dirNodes.push({
        type: "dir",
        name: compactName,
        path: compact.path,
        children,
        fileCount,
      });
    }
    dirNodes.sort((a, b) => a.name.localeCompare(b.name));
    const sortedFiles = [...dir.files].sort((a, b) => a.name.localeCompare(b.name));
    return [...dirNodes, ...sortedFiles];
  }

  return finalize(root);
}

export function collectTreeFilePaths<T extends { path: string }>(node: FileTreeNode<T>): string[] {
  if (node.type === "file") return [node.path];
  return node.children.flatMap((child) => collectTreeFilePaths(child));
}

export function collectTreeDirPaths<T extends { path: string }>(nodes: readonly FileTreeNode<T>[]): string[] {
  const dirs: string[] = [];
  for (const node of nodes) {
    if (node.type === "dir") {
      dirs.push(node.path, ...collectTreeDirPaths(node.children));
    }
  }
  return dirs;
}

export type FlatTreeRow<T extends { path: string } = ChangedFile> = {
  node: FileTreeNode<T>;
  depth: number;
};

export function flattenFileTree<T extends { path: string } = ChangedFile>(
  nodes: readonly FileTreeNode<T>[],
  collapsedDirs: ReadonlySet<string>,
  depth = 0,
): FlatTreeRow<T>[] {
  const result: FlatTreeRow<T>[] = [];
  for (const node of nodes) {
    result.push({ node, depth });
    if (node.type === "dir" && !collapsedDirs.has(node.path)) {
      result.push(...flattenFileTree(node.children, collapsedDirs, depth + 1));
    }
  }
  return result;
}

export type DiffLine = {
  kind: "meta" | "hunk" | "context" | "add" | "del";
  oldLine: number | null;
  newLine: number | null;
  text: string;
};

const hunkHeaderPattern = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

export function parseUnifiedPatch(patchText: string): DiffLine[] {
  if (!patchText) return [];
  const rawLines = patchText.split("\n");
  const lines: DiffLine[] = [];
  let oldNum = 0;
  let newNum = 0;
  let inHunk = false;

  for (const raw of rawLines) {
    const hunkMatch = hunkHeaderPattern.exec(raw);
    if (hunkMatch) {
      oldNum = Number.parseInt(hunkMatch[1], 10);
      newNum = Number.parseInt(hunkMatch[2], 10);
      inHunk = true;
      lines.push({ kind: "hunk", oldLine: null, newLine: null, text: raw });
      continue;
    }
    if (!inHunk) {
      if (
        raw.startsWith("diff --git ") ||
        raw.startsWith("index ") ||
        raw.startsWith("--- ") ||
        raw.startsWith("+++ ") ||
        raw.startsWith("new file ") ||
        raw.startsWith("deleted file ") ||
        raw.startsWith("rename ") ||
        raw.startsWith("similarity ") ||
        raw.startsWith("Binary files ") ||
        raw.startsWith("Binary file ")
      ) {
        lines.push({ kind: "meta", oldLine: null, newLine: null, text: raw });
        continue;
      }
    }
    if (inHunk && raw.startsWith("+")) {
      lines.push({ kind: "add", oldLine: null, newLine: newNum++, text: raw.slice(1) });
    } else if (inHunk && raw.startsWith("-")) {
      lines.push({ kind: "del", oldLine: oldNum++, newLine: null, text: raw.slice(1) });
    } else if (inHunk && raw.startsWith("\\")) {
      lines.push({ kind: "meta", oldLine: null, newLine: null, text: raw });
    } else if (inHunk) {
      const content = raw.startsWith(" ") ? raw.slice(1) : raw;
      lines.push({ kind: "context", oldLine: oldNum++, newLine: newNum++, text: content });
    } else {
      lines.push({ kind: "meta", oldLine: null, newLine: null, text: raw });
    }
  }
  return lines;
}

export type SideBySideRow =
  | { kind: "banner"; bannerKind: "hunk" | "meta"; text: string }
  | { kind: "pair"; left: DiffLine | null; right: DiffLine | null };

export function buildSideBySideRows(lines: readonly DiffLine[]): SideBySideRow[] {
  const rows: SideBySideRow[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (line.kind === "hunk" || line.kind === "meta") {
      rows.push({ kind: "banner", bannerKind: line.kind, text: line.text });
      index++;
      continue;
    }
    if (line.kind === "context") {
      rows.push({ kind: "pair", left: line, right: line });
      index++;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (index < lines.length && lines[index].kind === "del") {
      dels.push(lines[index++]);
    }
    while (index < lines.length && lines[index].kind === "add") {
      adds.push(lines[index++]);
    }
    const count = Math.max(dels.length, adds.length);
    for (let i = 0; i < count; i++) {
      rows.push({ kind: "pair", left: dels[i] ?? null, right: adds[i] ?? null });
    }
  }
  return rows;
}
