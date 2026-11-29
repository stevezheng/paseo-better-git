## Why

用户从提交图找到基准后，希望直接建分支或更新远端引用。实际切换分支需要独立入口和主机侧检查，避免改动或 worktree 被意外影响。

## What Changes

- 从指定提交创建分支，保持当前检出分支。
- 只允许干净的主检出目录切换到可用的本地分支。
- 提供独立的 Fetch 入口，失败时保留当前图并显示原因。

## Capabilities

### New Capabilities

- `safe-branch-and-fetch-actions`：创建分支、安全切换分支和手动 Fetch。

### Modified Capabilities

无。

## Impact

增加 Git 写入 RPC 和面板操作入口，保持预览与实际切换为两个操作。
