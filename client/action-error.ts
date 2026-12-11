import { missingWorkspaceDirectoryPrefix } from "../shared/git.ts";

export class GitActionError extends Error {
  readonly canRetryNoVerify: boolean;
  readonly timedOut: boolean;

  constructor(message: string, options?: { canRetryNoVerify?: boolean; timedOut?: boolean }) {
    super(message);
    this.name = "GitActionError";
    this.canRetryNoVerify = Boolean(options?.canRetryNoVerify);
    this.timedOut = Boolean(options?.timedOut);
  }
}

const rpcPrefixPattern = /^Request failed:\s*/;
const rpcMetaSuffixPattern = /\s+requestType=\S+(?:\s+code=\S+)?$/;

export function formatRpcErrorMessage(error: unknown): string {
  const raw = error && typeof error === "object" && "userMessage" in error && typeof error.userMessage === "string"
    ? error.userMessage
    : error instanceof Error
      ? error.message
      : String(error);
  return raw.replace(rpcPrefixPattern, "").replace(rpcMetaSuffixPattern, "").trim() || raw.trim();
}

export function isMissingWorkspaceDirectoryError(error: unknown): boolean {
  return Boolean(error) && formatRpcErrorMessage(error).startsWith(missingWorkspaceDirectoryPrefix);
}

export interface ActionErrorSummary {
  isLong: boolean;
  headline?: string;
  preview: string;
  full: string;
  totalLines: number;
}

const shortLineLimit = 4;
const shortCharLimit = 240;
const tailLineLimit = 6;
const tailCharLimit = 480;

function extractTailPreview(body: string): string {
  const lines = body.split("\n");
  while (lines.length > 0 && !lines[lines.length - 1].trim()) lines.pop();
  if (lines.length === 0) return "";

  const picked: string[] = [];
  let chars = 0;
  for (let i = lines.length - 1; i >= 0 && picked.length < tailLineLimit; i--) {
    const line = lines[i];
    if (picked.length === 0 && line.length > tailCharLimit) {
      return `…${line.slice(-tailCharLimit).trimStart()}`;
    }
    if (picked.length > 0 && chars + line.length + 1 > tailCharLimit) {
      break;
    }
    picked.unshift(line);
    chars += line.length + 1;
  }
  return picked.join("\n").trim();
}

export function summarizeActionError(message: string): ActionErrorSummary {
  const full = message.replace(/\r\n?/g, "\n").trim();
  const lines = full ? full.split("\n") : [];
  const totalLines = lines.length;

  let headline: string | undefined;
  let body = full;
  if (lines.length > 1 && /^Git 操作超时/.test(lines[0])) {
    headline = lines[0];
    body = lines.slice(1).join("\n").trim();
  }

  const bodyLines = body ? body.split("\n") : [];
  const isLong = bodyLines.length > shortLineLimit || body.length > shortCharLimit;
  if (!isLong) {
    return { isLong: false, headline, preview: body, full, totalLines };
  }

  const preview = extractTailPreview(body);
  return {
    isLong: true,
    headline,
    preview: preview || body.slice(-tailCharLimit),
    full: body,
    totalLines: bodyLines.length,
  };
}

export function actionErrorTitle(
  kind: string | undefined,
  error: { canRetryNoVerify?: boolean; timedOut?: boolean },
): string {
  if (error.timedOut) {
    if (kind === "commit") return "提交超时";
    if (kind === "finish") return "完成合并超时";
    return "Git 操作超时";
  }
  if (error.canRetryNoVerify) {
    if (kind === "finish") return "合并提交被 Git Hook 拦截";
    return "提交被 Git Hook 拦截";
  }
  if (kind === "commit") return "提交失败";
  if (kind === "message") return "生成提交说明失败";
  if (kind === "fetch") return "Fetch 失败";
  if (kind === "inspect" || kind === "sync") return "同步失败";
  if (kind === "merge" || kind === "resolve" || kind === "finish" || kind === "abort") return "合并操作失败";
  if (kind === "analyze-cleanup" || kind === "apply-cleanup") return "清理操作失败";
  return "操作失败";
}
