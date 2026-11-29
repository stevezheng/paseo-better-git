## Why

提交图可以定位历史节点。排查变更时还需要读完整的提交说明、查看每个文件的改动，并确定从一次提交到另一次提交增加和删除了什么。

## What Changes

- 展开提交查看完整说明和变更文件，按需读取逐行 Diff。
- 设置对比基准并选定目标，允许交换对比方向。

## Capabilities

### New Capabilities

- `commit-details-and-comparison`：提交详情、按文件查看 Diff 和提交对比。

### Modified Capabilities

无。

## Impact

扩展提交行和客户端交互，并新增只读 Git Diff RPC。
