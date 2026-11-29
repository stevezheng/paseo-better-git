# Better Git

Better Git 在 Paseo 工作区展示当前改动、分支和提交图，支持查看逐文件 Diff、对比提交及查询文件历史。

需要 Paseo 0.18.1 或更高版本。安装到工作区所属的主机，确保该主机已在「设置 → 插件」启用插件。

```sh
npm ci
paseo plugin install "$PWD"
```

在工作区的「＋ 新标签页」选择 **Better Git**，也可以从 Explorer 的新标签页菜单打开。远程工作区需在对应的远程主机安装本插件。

点击分支名称可打开分支列表。点击分支只预览历史，通过同一列表的「切换」按钮才会切换。切换仅在干净的主检出目录开放。提交详情提供「新建分支」，面板顶部的 `Fetch` 用于更新远端引用。

```sh
npm run typecheck
npm test
```
