## Why

工作区需要一个独立面板来查看提交的分叉关系和当前改动，便于从本机或远程工作区追查历史，并在保持当前检出分支的情况下预览其他分支。

## What Changes

- 在工作区和 Explorer 提供 Better Git 面板。
- 加载当前分支、本地分支或全部引用的提交图，支持分支预览与分页。
- 打开、切回或手动刷新面板时读取工作区的本地 Git 状态。

## Capabilities

### New Capabilities

- `workspace-commit-graph`：工作区 Git 状态、提交图和分支预览。

### Modified Capabilities

无。

## Impact

新增 Paseo 插件及其只读 RPC。
