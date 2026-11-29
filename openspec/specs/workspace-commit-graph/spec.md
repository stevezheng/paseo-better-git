# workspace-commit-graph Specification

## Purpose
TBD - created by archiving change add-workspace-commit-graph. Update Purpose after archive.
## Requirements
### Requirement: 工作区提交图

插件 SHALL 在工作区新标签页和 Explorer 提供 Better Git 面板，并通过工作区所属主机读取当前分支、未提交改动和提交图。

#### Scenario: 打开 Git 工作区

- **WHEN** 用户打开 Better Git
- **THEN** 面板显示当前分支、未提交改动和最近最多 500 条提交，默认包含本地分支

#### Scenario: 切换范围和预览分支

- **WHEN** 用户查看当前分支、本地分支、全部引用或预览单个分支
- **THEN** 面板展示对应历史，全部引用包含远端引用和标签，预览不移动 HEAD

#### Scenario: 加载更早提交

- **WHEN** 用户滚动至已加载历史末尾且还有更早提交
- **THEN** 面板追加下一批提交并保持跨页的分叉与合并连接

### Requirement: 本地状态刷新

面板 SHALL 在切回和手动刷新时重新读取同一工作区的 Git 状态。

#### Scenario: 所属主机产生新提交

- **WHEN** 本机或远程工作区新增提交后用户切回面板
- **THEN** 面板显示该工作区的新提交，并尽量保留选中提交

#### Scenario: Git 远端不可用

- **WHEN** Git 远端不可访问且用户点击刷新
- **THEN** 面板仍能刷新本地提交和引用
