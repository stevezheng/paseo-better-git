# AGENTS.md

## 改完代码后自动重载 Better Git 插件

每次修改插件源码或清单（`index.client.tsx`、`index.server.ts`、`client/`、`server/`、`shared/`、`paseo-plugin.json`）后，在结束任务并向用户汇报前，必须按顺序完成以下校验与重载：

1. **校验代码**：运行 `npm run typecheck`；若改动涉及 `server/` 或 `shared/`，同时运行 `npm test`。
2. **重载并确认状态**：通过 Paseo CLI 重载插件 ID `better-git`（非交互 shell 中 `paseo` 可能不在 `PATH`，回退到 macOS 应用内 CLI）：

   ```sh
   PASEO_BIN="$(command -v paseo || echo /Applications/Paseo.app/Contents/Resources/bin/paseo)"
   "$PASEO_BIN" plugin reload better-git
   "$PASEO_BIN" plugin ls better-git
   ```

3. **完成判据**：`plugin ls better-git` 显示 `STATUS` 为 `running` 且 `ERROR` 为空。

### 异常处理与边界

- 重载失败或状态非 `running` 时，运行 `"$PASEO_BIN" plugin logs better-git` 排查原因、修复代码，然后重新执行校验与重载，直到状态为 `running`。
- 始终通过 `paseo plugin reload better-git` 生效改动；不要重启 Paseo daemon，以免中断正在运行的 agent。
- 若本机尚未从当前仓库安装 `better-git`（插件缺失或 `SOURCE` 指向别处），直接向用户说明情况，确认后再执行安装或修改 daemon 的 `pluginsEnabled`。
