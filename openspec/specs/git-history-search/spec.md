# git-history-search Specification

## Purpose

在 Better Git 中过滤已加载的提交，或跨分页查找当前范围内的文件历史。

## Requirements

### Requirement: 按关键词查找提交

面板 SHALL 按提交说明、作者、哈希或分支名匹配已加载的提交，并标明搜索范围。

#### Scenario: 匹配已加载的提交

- **WHEN** 用户输入提交说明、作者、哈希或分支名中的关键词
- **THEN** 面板显示匹配的提交及已加载范围

### Requirement: 按文件路径查找历史

面板 SHALL 支持查询当前引用范围内与指定文件路径有关的完整历史，并在变更文件菜单提供入口。

#### Scenario: 查找较早的文件提交

- **WHEN** 用户从变更文件菜单查找该文件历史
- **THEN** 面板按该路径查询，包括首批 500 条提交之前的结果

#### Scenario: 切换文件历史范围

- **WHEN** 文件历史显示时用户切换提交图范围
- **THEN** 面板在新的引用范围内重新查询同一条路径
