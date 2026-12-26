# Herdr Studio 交接记录

最后更新 **2026-12-26 13:39:31 +08:00**

## 状态快照

- **2026-12-26 13:39:31 +08:00** 本地 main 从 aa89aa8 快进至 0fe85be（含 06ac49a、e8d0438），热安装完成，未推送。以相同提交的修复工作树运行 install.install()，更新 7 个模块文件，458 个安装文件和 5 个工具的执行权限核验通过。studio、studio-home、studio-menu 加载通过，7 个工作区、9 个标签、2 个终端及焦点一致，窗口零错误。备份在 ~/.config/herdr-app/backups/studio-install-e9b0e8e17cc341f6895bb27624754139。原 main 交接记录已整合并另存 stash 32969a0。接手运行 `git status -sb && git log -4 --oneline main`。

- **2026-12-26 13:36:26 +08:00** 开始本地交付。已整合 main 原有的 3 条未提交交接记录，原件备份在修复工作树的 .cache/main-handoff-0ed3d29.md。计划在 `fix/bug修复和优化` 提交后，从 aa89aa8 快进本地 main 并热安装。接手核验 `git status -sb && git log -3 --oneline main`。不推送。

- **2026-12-26 13:29:05 +08:00** 本轮收尾。接手执行 `git status -sb && git diff --check`，包含待纳入的 `mods/studio/preview_watch.js` 与 `tests/preview_watch.cjs`。审查后 `bash tests/run.sh`（log/studio-review-final.log，266 个导入符号、48 个 JS 文件、隔离安装及回滚）和两个源码模块的 herdr-app check 全部通过，修改代码均小于 20,000 B。监听与慢网络为模拟测试，未接真实远端或做实窗像素比对。Studio 仅改工作树，未热装、提交或推送。Codex 本机默认配置已生效，详见下文。

- **2026-12-26 13:28:15 +08:00** Herdr Codex helper `studio-review-1226`（t3w，GPT-6.3-Astra high）已完成独立只读审查，已核对终端最终报告。覆盖 e8d0438 后全部 11 个变更代码和测试文件，未报高风险。主会话已修正 3 个中风险及 1 个低风险回归，未增派 helper。
  - 接手运行 `node tests/preview_watch.cjs && node tests/review.cjs && python3 -B tests/test_git_mirror.py`。补测监听失败期间遇慢读取后补读、同目录切分支优先于历史翻页、变更文件截断后及时释放原列表、折叠错过镜像轮询后展开仅补读一次。专项和全量已通过。
  - `python3 -B .cache/bench_tracked.py` 模拟工作区和暂存区各 5 万路径，输出与 HEAD 相同，峰值分配 26.90 → 26.91 MiB。15 万条未跟踪路径复测 37.64 → 1.90 MiB，25.38 → 7.23 ms。详见 log/bench-tracked.log 和 log/bench-untracked-final.log，24 组 UI 对比复测通过。

- **2026-12-26 13:20:39 至 13:24:48 +08:00** 本机新 Codex 对话按用户选择使用自动审查，保留 workspace-write。通过 app-server config/read 验证默认设置与当前项目，不修改 Herdr 启动参数或已有对话。见 [Codex 配置参考](https://learn.chatgpt.com/docs/config-file/config-reference)。

- **2026-12-26 13:20:22 +08:00** `fix/bug修复和优化` 在 e8d0438 上修复提交展开中断后卡住、慢速原生远程读取被定时器反复抢占、异步文档绕过缓存上限。接手执行 `node tests/review.cjs && node tests/preview_watch.cjs && node tests/documents.cjs`。更改在工作树，未提交、热装或推送。
  - [review.js](mods/studio/review.js) 按请求编号清理忙状态，重返时复核仓库后重载展开项，自动刷新等待翻页。新增 [preview_watch.js](mods/studio/preview_watch.js) 区分定时轮询和文件事件，手动刷新与文件变化仍可抢占。折叠时暂停普通镜像轮询，保留草稿检查，目录内容不变时沿用筛选缓存。30 个倒序返回的普通文件保留当前页和最近 8 个后台页。
  - [git_history.py](mods/studio/git_history.py) 按响应预算逐项处理未跟踪文件，变更数按快照去重复用。运行 `python3 -B .cache/bench_review.py` 与 HEAD 对比，15 万条合成路径返回相同的 7812 项及提示，Python 处理阶段峰值分配 37.64 → 1.90 MiB，7 次中位 25.38 → 7.35 ms，未测 Git 扫描或整机用量。见 log/bench-review.log。
  - 沙箱外 `bash tests/run.sh` 通过，含休眠、恢复、隔离安装与回滚（log/studio-check.log）。沙箱内 launchd 不可用，沙箱外 `herdr-app check mods/studio && herdr-app check mods/studio-home` 通过。主题、布局、图标未改，`node .cache/compare-studio-ui.cjs` 对比 24 组深浅主题、宽度和折叠状态的组件调用一致（log/compare-studio-ui.log），未做实窗像素比对。

- **2026-12-26 13:15:28 +08:00** 在 e8d0438 上继续排查。运行 `node tests/documents.cjs` 与 `node tests/review.cjs` 已复现倒序返回的 30 个文件全部驻留、切离再返回后提交读取卡住。已修复复测。原版全测见 log/check-baseline.log，沙箱拒绝 /bin/ps 导致 3 项休眠测试失败，沙箱外单跑 `python3 -B tests/test_runtime_dormancy.py` 6 项通过。保持布局和主题不变，使用隔离安装测试。

- **2026-12-25 22:05:06 +08:00** `fix/bug修复和优化` 的 94 个文件已本地提交为 `06ac49a`，随后运行 `python3 install.py` 完成安装，未合并或推送。接手运行 `git status -sb && herdr-app status`。
  - `bash tests/run.sh`、源码 Studio 和 studio-home 检查通过。安装后逐字节核对 457 个文件一致，5 个工具可执行；安装版 studio、studio-home 和 studio-menu 的 `herdr-app check` 均通过。Studio 布局、7 个工作区、12 个标签、5 个终端及焦点未变，errors 为空。58 个旧文件备份于 `~/.config/herdr-app/backups/studio-install-d6576174d86b4793a44e7d1190575a7a/`。

- **2026-12-25 21:41:45 +08:00** 分支 `fix/bug修复和优化` 已完成两轮独立只读审查（`review-fixes` / `t2z`，`GPT-6.3-Astra medium`）后的全部高/中风险问题修复与回归验证，尚未热装与提交。`t2z` 当前空闲（因 Ferret 账号「etway」剩余 9% 低额提醒，已暂停继续派发，待用户切号后按需三审）。接手运行 `bash tests/run.sh && herdr-app check mods/studio && herdr-app check mods/studio-home`。
  - **独立审查修复加固**（新增 [mods/studio/todo_store.js](mods/studio/todo_store.js) 与 [tests/todos_sync.cjs](tests/todos_sync.cjs)）：
    - 安全边界：`private_names.py` 仅豁免非叶子 `.github`、`.cache` 及精确匹配 `.{name}.studio-{32hex}` 的工作树目录（仍拦 `.config`/`.codex`/`.ssh` 及含敏感词段工作树名）；`transfer_io.py`/`commit_text.py` 恢复对 `root` 的 `O_NOFOLLOW`；`mirror.py` 缓存命中改写独立 `.seen` 标记不再触碰快照 `mtime`/`ctime`（避免失效 `slides.py`/`Render.swift` 缓存），`list`/`get`/`refresh` 免额外 `detect`。
    - Git 与工作树：`git.js` 探测读取异常清除缓存并回退 `mirrorGit()`，`switchBranch()` 写前绕过负缓存强制复核，`dirty()` 合并为单次 `git status`；`agent_branch.py` 建树失败不再 `--force`/`rmtree`/全仓 `prune`，无论 `added` 真假均核验新建分支所有权与目标 OID 后再安全 `branch -d`，失败或 OID 变动时保留并明确报告。
    - Runtime 引擎：`launcher_ops.py` 条件写盘与首次回滚统一校验 `generation` + `launcherPid` + 预期 `sessionId`，写盘失败保留 `_stop_pending` 退避重试；`launcher.py` 退出 `finally` 改为 `remove_owned_instance()` 按 `launcherPid` 条件删除；`stop_for_switch()` 先校验恢复参数再停进程；`history.py` `codex_safe_args()` 正确解析 `resume` 子命令后选项并对未知选项 fail-closed 返回 `None`；`dormancy.py` `tools_only` 严格按白名单拒绝附着式内联参数。
    - Swift 与 UI：`Web.swift` 引入 `navigationGeneration`/`loadedGeneration` 代次，校验 `scrollTo` 无错才放行截图并在 `takeSnapshot` 完成回调复核代次防旧图覆盖；`Render.swift` 缓存键补入版本号 `v2`、`st_dev`/`st_ino`、纳秒 `mtime`/`ctime`；`Lid.swift` 的 `stop` 与 `restore` 均仅在明确 `disabled == false` 时删除 `owned`；`main.js` 仅同版本 `page` 翻页复用 `deck`；`scroll.js` 新增 `disposeSplit()` 释放前取消防抖回调；`todos.js` + `todo_store.js` 读失败停写、历史移回防复活已彻删卡片、编辑/删除按 `id`/`sent`/`text` 基准冲突停写。
  - **全量验证**：全仓库所有代码文件均 `<= 20,000` B（`git diff --check` 通过）；`bash tests/run.sh`（263 symbols / 47 files、全部 32 项 `.cjs`、10 项 Python、Swift `test_lid.py` 与 `install_check.py`）100% 通过；`herdr-app check mods/studio` 与 `mods/studio-home` 通过；6 个 Swift 工具 `-O` 零警告。

- **2026-12-25 21:09:22 +08:00** 三种主 Agent 均可派发和复用三种 Herdr helper。改动在 ../ferret/docs/skills/herdr-helper/scripts/launch.py:103，Studio 代码未改。已同步安装包和共享技能，t2s 只读预检通过，测试及备份见 ../ferret/HANDOFF.md。

- **2026-12-25 20:54:08 +08:00** 分支 `fix/bug修复和优化` 首轮全仓库 Bug 修复与高/中高收益性能优化完成（新增 `mods/studio/runtime/launcher_ops.py` 并纳入 `install.py` 强依赖），全量测试通过后交由 `t2z` 独立审查并完成两轮收尾加固（见上条）。

- **2026-12-25 20:17:06 +08:00** main 已推送至 aa89aa8。工作区排序（e434421）和 feat/分支功能优化（2a739c9）均已合入 origin/main，已删除两个本地分支及工作树。运行 `git branch -a && git worktree list` 核对。Studio 的工作树登记已清空，关闭历史仍在。项目 .cache/ 已清空，旧记录中的缓存截图已清除。分支日志见 log/closed-branches/ 下对应提交短号。

- **2026-12-25 20:14:16 +08:00** 本次仅推送 main 到 origin/main，含 4281465 之后到 2a739c9 的 4 个提交及本条记录。推送前远端为 4281465，差异检查通过。接手运行 `git status -sb` 核对同步状态。

- **2026-12-25 20:13:02 +08:00** 本次交付从 `5917561` 快进合并分支行高亮修复到本地 main，保留功能分支，不推送。提交前复测下列 5 项通过。接手运行 `git log -1 --oneline main` 核对提交。

- **2026-12-25 20:12:07 +08:00** `5917561` 已快进合入本地 main。之后在 feat/分支功能优化 修整 Git 管理分支行，已热更新。接手运行 `node tests/branch_menu.cjs`。branch_ui.js 整行绘制悬停或选中底色，当前行保留强调色短线，操作按钮独立响应。branches.js 同步行距和组标题对齐。
  - 导入、分支菜单、Agent 分支、状态栏和切换测试通过。隔离窗口用模拟悬停数据检查浅深色布局，见 .cache/highlight-final-{light,dark}/ 的 branches.png 和 closed.png。源码和安装版 herdr-app check 通过，更新并比对 2 个模块，7 个工作区、9 个标签、2 个终端及焦点未变，errors 为空。备份 ~/.config/herdr-app/backups/studio-install-59c39347b31046899c35f90ca4d4d9a4。

- **2026-12-25 20:06:32 +08:00** 本次交付将 `feat/分支功能优化` 从共同基线 `dff36ae` 快进合并到本地 `main`，保留功能分支，不推送。接手运行 `git merge-base --is-ancestor feat/分支功能优化 main` 核对合并，退出码 0 表示已包含。提交前复测导入、Git 菜单、Agent 独立工作树、状态栏及分支切换，全部通过。

- **2026-12-25 20:04:43 +08:00** feat/分支功能优化 已按最新要求热更新。右下角 Git 管理保留双页签、[关闭和重新打开](SLEEP.md#关闭分支与保留对话)，删除和合并由用户另行安排 Agent 处理。撤下删除入口、删除引用逻辑和会话迁移，保留原有自动回收干净工作目录的规则。「工作区排序」仍关闭，Git 分支和含忽略文件的目录均保留。
  - 接手运行 `node tests/branch_menu.cjs && node tests/agent_branches.cjs && node tests/status_bar.cjs`。全部 JS 测试通过（log/close-only.log），临时 Git 仓库和模拟点击验证关闭及恢复不改分支和文件。5 项休眠测试、源码和安装版 herdr-app check 通过。热装 11 个模块，核对 14 个，旧版 3 个专用模块已备份后移除。7 个工作区、9 个标签、2 个终端及焦点未变，errors 为空。备份 ~/.config/herdr-app/backups/studio-install-5690bc41088942b6b7609dd0f53f7f9e。

- **2026-12-25 19:47:10 至 19:58:32 +08:00** 右下角 Git 管理取代侧栏合并入口，加入分支关闭、独立列表和搜索。旧版还提供本地删除与对话迁移，已撤下。旧版实窗和回归记录见 .cache/git-sample-dark/、log/merged-full.log，备份 ~/.config/herdr-app/backups/studio-install-f0496f15332642f2b6fae0638f1a7fc5。

- **2026-12-25 19:21:37 +08:00** 本地 main 已从 4281465 快进到 e434421，未推送。工作区命名、置顶、排序及卡片动效已合并，合并前后导入、排序、工作区、侧栏、新建和收件箱测试均通过。接手运行 `node tests/workspace_order.cjs && node tests/sidebar.cjs`。

- **2026-12-25 18:56:39 +08:00** 已热更新工作区排序动效，未提交。接手运行 `node tests/workspace_order.cjs`。`mods/studio/workspace_motion.js` 按固定标题位置预览，松手提交，右键移动和置顶复用原生过渡。示例窗口分帧见 .cache/workspace-motion/final/sheet.png，手势由模拟测试覆盖。临时副本全测通过（log/workspace-motion-full.log），源码及安装版 herdr-app check 通过。4 个文件一致，运行窗口 errors 为空，顺序、标签、终端及焦点未变。备份 ~/.config/herdr-app/backups/studio-install-b7d7c474735d41079bdb084d981262d3。

- **2026-12-25 18:53:40 +08:00** 「工作区排序」增加卡片抬起、相邻工作区让位及菜单排序过渡。接手运行 `node tests/workspace_order.cjs && node tests/sidebar.cjs`。已通过拖动、缩放、滚动、取消与菜单模拟测试，独立 Herdr 窗口用示例数据采帧，见 .cache/workspace-motion/first/。尚未热装动效。

- **2026-12-25 17:37:24 +08:00** 分支「工作区排序」已完成并热更新，本次未提交、合并或推送。接手执行 `node tests/workspace_order.cjs && node tests/workspaces.cjs`。操作见 [界面操作](README.md#界面操作)。
  - 完整 `bash tests/run.sh` 在普通临时目录的同版源码副本通过，见 log/workspace-full.log（.cache/test_snapshot.py）。直接在隐藏工作树下跑会触发传输测试的敏感路径规则。源码及安装版 Studio、studio-home 的 herdr-app check 通过，status 的 errors 为空。
  - 通过 install.deploy 仅更新 6 个模块，已逐一比对，备份 ~/.config/herdr-app/backups/studio-install-90997089ae264ec491d72c3be6f8f9e4。安装前后 7 个工作区、9 个标签、2 个终端和焦点一致。实窗 .cache/workspace-sidebar.png 确认侧栏和进行中都显示 herdr-studio。拖放、菜单重命名、跨机器排序及首次启动衔接使用模拟测试，未改动用户的顺序和命名。

- **2026-12-25 17:35:02 +08:00** 已实现文件夹默认名、重命名与恢复、组内拖动和常用置顶。接手运行 `node tests/workspace_order.cjs`。Studio 通过 workspaceRoots.titleFolder 保存原始文件夹，原生 named 优先，workspaceOrder 保存本机顺序，含待启动项和暂时离线的机器。原生 space.move 不能跨机器，故仅调整 Studio。新工作区首次启动时以新 ID、机器和准确启动目录匹配，保留选择的文件夹与排序。
  - 专项测试、源码两个模块和 .cache/ws-ui 示例界面 herdr-app check 已通过。隐藏工作树的绝对路径触发 tests/test_transfer.py 的敏感目录保护，沙箱还限制进程检查。完整测试在普通临时目录中的源码副本重跑，见 log/workspace-full.log。

- **2026-12-25 17:26:56 +08:00** 分支「工作区排序」基于 4281465。已确认侧栏直接拼接待启动和原生列表，未提供排序。workspaces.js 在有 cwd 时将原生动态标题写入 workspaceRoots，当前分支对话的目录已映射回原仓库，但名称仍显示临时目录。计划单独保存标题来源和 Studio 侧栏顺序，保留原生自定义名与启动路径选择。接手运行 `node tests/workspaces.cjs`。

- **2026-12-25 12:12:00 至 17:19:11 +08:00**（已合并压缩的早期交付记录）：
  - **16:44:42 至 17:19:11**：移除旧工作树入口后实现按分支隔离 Agent 新对话与同分支共享目录（`mods/studio/agent_branch.js`、`agent_branch.py`），校验 Git 元数据并每分钟回收已并入主分支且干净无占用的 Studio 工作目录，实测中文分支 `侧栏优化`、`功能/侧栏优化` 通过，合入 `main`（3402e9b → 4281465）并热装。日志：`log/branch-only-tests.log`、`log/agent-branch-tests.log`、`log/shared-branch-tests.log`。
  - **12:12:00 至 15:24:11**：完成待办卡片改造与阴影/横滑/展开修复（`mods/studio/todos.js`、`todo_motion.js`、`todo_drop.js`、`layouts/studio.json`），支持右侧叠放、横向翻卡、逐张展开、侧边抛飞删除与 7 天历史归档自动清理，合入 `main`（2deab0e → 53c6d7c）并热装。验证：`node tests/todos.cjs`、日志 `log/todo-{stack,horizontal,flow,edge-full}-tests.log`、截图 `.cache/todo-stack/`。

- **2026-12-25 12:12:00 +08:00** feat/todo-cards 基于 f4a5092 完成待办卡堆、展开动画、长文本预览、拖放与 7 天历史。实现见 mods/studio/ 下 todo_motion.js、side.js、todos.js、todo_drop.js。说明见 TODOS.md，测试见 tests/todos.cjs。后续调整见上方记录。

- **2026-12-25 01:05:06 至 01:32:55 +08:00** `fix/per-agent-branches` 合入 `main`（2709e7c）并热装；待办与工作区共用 `frame.js` 高亮、⌘Enter 保存与草稿粘贴（787a7ed）。日志：`log/agent-branches-final.log`、`log/todos-draft.log`。
