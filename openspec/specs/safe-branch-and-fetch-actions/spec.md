# safe-branch-and-fetch-actions Specification

## Purpose

在 Better Git 中从历史提交创建分支，在干净的主检出目录安全切换本地分支，并通过手动 Fetch 更新远端引用。操作受阻时提供明确原因。

## Requirements

### Requirement: 从提交创建分支

用户 SHALL 能从选中的提交创建本地分支，并保留当前 HEAD。

#### Scenario: 从历史提交建分支

- **WHEN** 用户选中历史提交并输入有效的新分支名
- **THEN** 新分支指向该提交，当前检出分支保持原位

### Requirement: 安全切换分支

面板 SHALL 提供独立的切换入口，仅允许无未提交改动的仓库主检出目录切换到可用的本地分支。

#### Scenario: 在干净的主检出目录切换

- **WHEN** 用户对可用的本地目标执行切换
- **THEN** 当前分支变为目标分支，面板重新读取本地状态

#### Scenario: 阻止不安全的切换

- **WHEN** 当前仓库有未提交改动、处于独立 worktree，或目标分支已在其他 worktree 检出
- **THEN** 当前分支和改动保持原位，面板显示阻止原因，并在目标已被占用时提示使用对应工作区

### Requirement: 手动 Fetch

面板 SHALL 提供独立 Fetch 入口。普通刷新仅读取本地 Git 状态。

#### Scenario: 更新远端引用

- **WHEN** 用户执行 Fetch 且远端可用
- **THEN** 面板重新读取并显示更新后的远端引用

#### Scenario: Fetch 失败

- **WHEN** Fetch 返回错误
- **THEN** 面板显示失败原因并保留当前视图
