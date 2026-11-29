# commit-details-and-comparison Specification

## Purpose

在 Better Git 中查看单次提交的完整说明和文件改动，以及任意两次提交之间的变化。用户可以逐个文件展开补丁，并交换对比方向来确认新增和删除。

## Requirements

### Requirement: 查看提交详情

用户 SHALL 能展开任意已显示的提交，查看完整提交说明和变更文件，并可按需展开每个文件的逐行 Diff。

#### Scenario: 展开及收起提交

- **WHEN** 用户在有分叉或合并的提交图中展开或收起详情
- **THEN** 线路保持原有列位置并贯穿详情区

#### Scenario: 查看变更文件

- **WHEN** 用户展开包含新增、修改、删除或重命名文件的提交
- **THEN** 面板显示文件及变更类型，重命名显示原路径和新路径，点击文件才读取逐行 Diff

### Requirement: 对比两次提交

用户 SHALL 能从两次提交指定对比基准和目标，并能交换对比方向。

#### Scenario: 交换对比方向

- **WHEN** 用户选择两次提交并点击交换
- **THEN** 对比面板交换显示两次提交的角色，并同步反转文件新增和删除的方向
