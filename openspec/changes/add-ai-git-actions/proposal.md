## Why

Better Git 已能查看改动和提交历史。用户希望在同一个面板完成暂存、提交和同步，并可选择模型生成提交说明及处理合并冲突。

## What Changes

- 在改动区提供暂存、取消暂存、可编辑的提交说明和 AI 生成按钮。
- 在操作菜单提供 Fetch、拉取和推送，显示目标分支和提交数量。
- 本地与远端分歧时提供 AI 合并入口，并在合并提交或推送前展示结果供用户确认。

## Capabilities

### New Capabilities

- `ai-git-actions`：在工作区管理提交、远端同步及 AI 辅助合并。

### Modified Capabilities

无。

## Impact

涉及 Better Git 工作区面板、插件 RPC 和工作区主机上的 Git。AI 使用当前主机已配置的模型。
