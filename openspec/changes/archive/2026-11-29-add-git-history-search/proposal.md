## Why

提交图按批次读取。用户需要在已读提交里快速定位关键词，也需要跨过当前分页查询某个文件在整个所选范围内的提交历史。

## What Changes

- 按提交说明、作者、哈希和分支名过滤已加载的提交。
- 按文件路径查询所选范围的历史，可从变更文件菜单发起。

## Capabilities

### New Capabilities

- `git-history-search`：关键词搜索和文件路径历史。

### Modified Capabilities

无。

## Impact

增加面板搜索控制和文件菜单，扩展提交历史 RPC 的文件路径输入。
