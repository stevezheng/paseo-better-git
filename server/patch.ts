import type { ChangedFile, Revisions } from "../shared/diff.ts";
import { git, gitPreview } from "./git.ts";
import { readCheckoutPreview } from "./git-index.ts";

const charLimit = 150_000;
const lineLimit = 2000;
const patchFormat = ["--patch", "--src-prefix=a/", "--dst-prefix=b/"];
const diffOptions = ["--no-ext-diff", "--no-textconv", "--no-color", "--no-relative", "--find-renames"];

export function revisionDiffArgs({ base, target }: Revisions, format: string[], paths: string[] = []) {
  const args = base
    ? ["diff", ...diffOptions, ...format, base, target]
    : ["show", "--root", "--format=", "--diff-merges=first-parent", "--no-show-signature", "--no-notes",
      ...diffOptions, ...format, target];
  return ["--literal-pathspecs", ...args, "--", ...paths];
}

function filePaths({ path, previousPath }: ChangedFile) {
  return previousPath ? [previousPath, path] : [path];
}

export function readPatch(cwd: string, revisions: Revisions, file: ChangedFile) {
  return gitPreview(cwd, revisionDiffArgs(revisions, patchFormat, filePaths(file)), charLimit, lineLimit);
}

export async function readWorkingPatch(cwd: string, file: ChangedFile & { staged?: boolean }) {
  if (file.status === "?") {
    const preview = await readCheckoutPreview(cwd, file.path, charLimit, 8192);
    if (!preview) throw new Error("无法预览该文件。");
    if (preview.binary) return { text: `Binary file ${file.path} (untracked)`, truncated: false };
    const lines = preview.text ? preview.text.replace(/\n$/, "").split("\n", lineLimit) : [];
    const header = [
      `diff --git a/${file.path} b/${file.path}`, "new file mode 100644", "--- /dev/null", `+++ b/${file.path}`,
    ];
    const body = lines.slice(0, lineLimit - header.length - 1);
    const text = [...header, `@@ -0,0 +1,${body.length} @@`, ...body.map(line => `+${line}`)].join("\n");
    return { text, truncated: preview.truncated || lines.length > body.length };
  }
  const options = ["--literal-pathspecs", "--no-optional-locks", "diff", ...diffOptions, ...patchFormat];
  const read = (refs: string[]) => gitPreview(cwd, [...options, ...refs, "--", ...filePaths(file)], charLimit, lineLimit);
  if (file.staged) return read(["--cached"]);
  try {
    return await read(["HEAD"]);
  } catch (error) {
    if (await git(cwd, ["rev-parse", "--verify", "HEAD"]).then(() => true, () => false)) throw error;
    return read([]);
  }
}
