# Herdr Studio 交接记录

最后更新 **2026-12-27 14:05:00 +08:00**

## 状态快照

- **2026-12-27 14:05:00 +08:00** 已清理 DSH 工作区内全部项目级 `build`、`.cache`、`cache`、`log` 和 `logs` 临时目录。各仓库代码状态保持原样，`ferret` 的既有未提交改动未触碰。

最后更新 **2026-12-27 13:57:30 +08:00**

## 状态快照

- **2026-12-27 13:57:30 +08:00** 已将本地 `main` 保持在无 GUI 页面版本，并推送提交 `a9ea233`。GUI 版本提交 `3f25a9e` 已推送到远端 `feat/studio-chat-gui`。本地工作树和分支列表仅保留 `main`，GUI 源文件及本地 GUI 截图、测试缓存、日志已清理。

最后更新 **2026-12-27 02:39:47 +08:00**

## 状态快照

- **2026-12-27 02:39:47 +08:00** 只读确认三种 CLI 都有结构化消息。Codex 0.179.0-alpha.5.1 和 mcode 0.9.2 见 `mods/studio/runtime/reply.py:14,48`。agy 1.6.4 的 4 份 [transcriptPath](https://antigravity.google/docs/hooks/) 均有 USER_INPUT、PLANNER_RESPONSE，可从 `runtime/history.py:38` 关联。建议 GUI 只读历史，输入走原终端。未实现或验证逐字流、审批与手机联动。

- **2026-12-27 02:36:19 +08:00** GUI 方案咨询，未改代码或实测手机。按 [Herdr Mobile](https://herdr.dev/mobile/) 和 `layouts/studio.json:146`，手机连接 Core 终端，桌面自定义页面不会自动同步。若实现聊天页，建议保留原终端，并验证手机回复和休眠恢复（见 SLEEP.md）。

- **2026-12-26 17:06:56 +08:00** MCode 休眠修复已热装，未重启、未提交。`mods/studio/runtime/dormancy.py:172` 识别限定路径与参数的官方浏览器、Herdr MCP Lite 和 macOS Ferret MCP；`history.py:188` 检查唯一截断标题，`launcher_ops.py:219` 为首轮空闲欢迎页提供显式空白休眠与原参数恢复。保留草稿、任务、身份及未知进程保护。`bash tests/run.sh` 全通过（log/mcode-dormancy-20261226.log）；安装目录模拟 CLI 的空白及已保存会话休眠、唤醒失败和重试通过。备份 `~/.config/herdr-app/backups/studio-install-14b6785a50214ea0a069f4b37a9859cf` 已核对 5 个旧脚本、463 个安装项、5 个可执行文件。三个模块检查通过，6 工作区、8 标签、2 终端及焦点不变，无窗口错误。
  - 接手运行 `python3 -B tests/test_mcode_sleep.py`。实机只读：t4d 长标题匹配且工作中被拒；t4f 通过新空白页和工具检查，仍为不支持空白休眠的旧启动器。新开 MCode 标签可获得新启动器；旧空白标签发送首条消息、登记且空闲后走历史恢复。未操作真实会话做停启。

- **2026-12-26 17:00:56 +08:00** MCode 休眠排查（未改代码或会话）：后台 t4f 为 idle，未登记 sessionId，同工作区启动后没有新会话记录；安装版 `dormancy.py check` 两次返回「未确认已保存的原会话，暂不操作」。独立调用 `tools_only` 确认唯一直属子进程 `node …/mcode-browser.mjs` 不在工具许可范围；屏幕也不满足 `history.py:208` 的标题匹配条件。前台 t4d 正工作且已登记，不能据此判断工作结束后的结果。接手从 `mods/studio/runtime/dormancy.py:255`、`:211` 和 `history.py:60` 入手，在已发消息并空闲的后台会话复核 `check`，区分未建档与登记失败，确保仍保护草稿和未知子进程。

- **2026-12-26 16:56:39 +08:00** 已按用户要求在本机通过 `install.install()` 热安装居中唤醒版。只更新 `layouts/studio.json`、`mods/studio/{main,side,dormancy,todo_drop}.js`，无删除。5 个旧文件逐字节核验，备份 `~/.config/herdr-app/backups/studio-install-f81912c9269c4dcaaabe623404379387`。463 个安装项内容一致，5 个工具可执行，安装版 studio、studio-home、studio-menu 均通过 `herdr-app check`。前后 Studio 布局、6 个工作区、7 个标签、1 个终端及焦点不变，热载后复查窗口无错误。已核对安装版休眠页入口和居中逻辑，`node tests/dormancy.cjs` 通过。未切换或唤醒实际对话。接手可运行 `herdr-app status`，有休眠对话时点开验证只有点击中央「唤醒」才恢复。

- **2026-12-26 16:54:40 +08:00** 本地 main 工作树：点击休眠对话或侧栏月亮仅导航，唯一恢复入口是会话正文中央的「唤醒」，单击即恢复当前分屏，无额外弹窗。后台空闲 15 分钟规则不变。`layouts/studio.json:146` 的 stack 由 `mods/studio/main.js:293` 和 `mods/studio/dormancy.js:188` 同步；`mods/studio/dormancy.js:94` 派发前复核焦点和终端身份。保留原有未提交改动，本次未热装、未提交。
  - 接手运行 `node tests/dormancy.cjs`。旧实现已分别复现月亮和切换标签直接发送 wake；新用例覆盖 Studio.render 居中按钮、切换分屏、连点、重试和地址复用。`bash tests/run.sh` 全通过（`log/center-wake-20261226.log`，含隔离安装、回滚）；Studio、studio-home 及按 `install.popup_files` 组装的 studio-menu 通过 `herdr-app check`，不能直接检查缺少 native.js 的 studio-popup 源目录。待用户需要时在仓库运行 `python3 -B install.py` 一起安装布局和模块，再实窗验证切换不恢复、正文居中、单击恢复。未操作真实会话或截图。

- **2026-12-26 15:52:56 +08:00** 本地 main 工作区已按用户要求备份并热安装，未提交、未推送。移除自动和单次 AI 标题、API 设置和发送代码，保留双击改名、会话及本机 API 配置。工作区「＋ → 选择仓库」只列原始根目录和直接子仓库，不递归、不跟随目录符号链接；可直接启动 Agent、终端或继续选择分支。入口 `mods/studio/launch.js:69`，根目录 `mods/studio/workspaces.js:197`，选项只在当前弹窗生效。
- **2026-12-26 15:52:56 +08:00** `bash tests/run.sh` 通过，见 `log/remove-titles-repo-picker.log`。新回归先复现额外设置弹窗和仓库入口缺失，再验证手动改名、跨子仓库启动、嵌套 Git 根目录和远程路由。三版隔离升级均备份并清理 4 个原装脚本，自定义文件保留。热安装更新 12 个文件、移除 4 个旧脚本，16 个原件逐字节核对，备份 `~/.config/herdr-app/backups/studio-install-47b70b31c81e47588603fa834809ca71`。校验 463 个安装文件、5 个工具、三个模块加载均通过，6 个工作区、8 个标签、2 个终端、焦点和 API 配置元数据不变，应用 0 报错。Computer Use 缺权限，未做实窗截图与点击；未连真实远端。接手运行 `git status -sb && node tests/agent_branches.cjs && node tests/sidebar.cjs`。

- **2026-12-26 13:53:33 至 14:54:12 +08:00** 历史：`bd1870e`、`7df929d`、`3aaf0ac` 依次加入自动标题、Responses 与单次生成，并热安装。上一版备份 `~/.config/herdr-app/backups/studio-install-4db90d0ddb354f3695518d2273dac7d1`。当时仅用合成数据和回环服务测试，相关说明及专用测试已随功能移除。

- **2026-12-26 14:21:31 +08:00** 本地 main 已从 9dc602b 快进到功能提交 9fbfc99，从 main 热安装完成，未推送。接手运行 `git status -sb && git log -2 --oneline main && herdr-app status`。安装更新 18 个文件，原文件备份在 `~/.config/herdr-app/backups/studio-install-3058e57c9e594b40b4c1fa724b2260bd`。462 个安装文件逐字节比对一致，5 个工具可执行，安装版 studio、studio-home、studio-menu 均通过 `herdr-app check`。安装前后同为 Studio 布局、7 个工作区、10 个标签、3 个终端，焦点未变，无窗口错误。远程行为已做隔离回归，尚未连接实际服务器做端到端验证。

- **2026-12-26 14:17:56 +08:00** 收尾。当前代码通过 `bash tests/run.sh`、两个 Herdr 模块检查、隔离安装和回滚、`git diff --check`。改动代码最大 17,696 字节。工作树未提交、未推送或热装。接手运行 `git status -sb`，核对 7 个新增文件。远程仅使用本地模拟，真实远端和实际 CLI 布局待验证。重点检查带空格的链接、只读镜像、临时断线后重试及子终端。原生远程仍须终端显示路径。

- **2026-12-26 14:17:12 +08:00** t43 的 6 项审查意见已在 feat/多媒体预览 工作树修复。接手先运行 `git status -sb && git diff --check`。自动标签的 replyRoot 在点击后保留。transfer_io.py 按目录描述符逐层打开，本机和原生远程从已验证的内容预览和刷新。reply_files.py 限制远程带空格的路径边界，修正 URL 和中文标点；runtime/reply.py 检查截屏和输入区域并复用不依赖休眠资格的进程匹配。reply.js 查询失败最多重试两次。见 [文件预览](README.md#文件预览)。
  - 首轮完整回归 log/reply-fixes.log 已通过。新增无独立窗格的子终端、结构化新轮次和手动远程快照校验后，最终复跑通过，见 log/reply-fixes-final.log。安全用例见 tests/test_remote_reply.py。

- **2026-12-26 13:51:27 至 14:06:24 +08:00** 对话文件预览已覆盖本机、Ferret 镜像及 Herdr 原生远程。路径范围、只读限制与回退策略见 [文件预览](README.md#文件预览)。对应测试见 tests/reply.cjs、tests/test_reply_files.py、tests/test_remote_reply.py。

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

- **2026-12-25 21:41:45 +08:00** 分支 `fix/bug修复和优化` 经 `review-fixes` / `t2z` 两轮独立审查，高、中风险问题均已修复并回归。
  - **独立审查修复加固**（新增 [mods/studio/todo_store.js](mods/studio/todo_store.js) 与 [tests/todos_sync.cjs](tests/todos_sync.cjs)）：
    - 安全边界：`private_names.py` 仅豁免非叶子 `.github`、`.cache` 及精确匹配 `.{name}.studio-{32hex}` 的工作树目录（仍拦 `.config`/`.codex`/`.ssh` 及含敏感词段工作树名）；`transfer_io.py`/`commit_text.py` 恢复对 `root` 的 `O_NOFOLLOW`；`mirror.py` 缓存命中改写独立 `.seen` 标记不再触碰快照 `mtime`/`ctime`（避免失效 `slides.py`/`Render.swift` 缓存），`list`/`get`/`refresh` 免额外 `detect`。
    - Git 与工作树：`git.js` 探测读取异常清除缓存并回退 `mirrorGit()`，`switchBranch()` 写前绕过负缓存强制复核，`dirty()` 合并为单次 `git status`；`agent_branch.py` 建树失败不再 `--force`/`rmtree`/全仓 `prune`，无论 `added` 真假均核验新建分支所有权与目标 OID 后再安全 `branch -d`，失败或 OID 变动时保留并明确报告。
    - Runtime 引擎：`launcher_ops.py` 条件写盘与首次回滚统一校验 `generation` + `launcherPid` + 预期 `sessionId`，写盘失败保留 `_stop_pending` 退避重试；`launcher.py` 退出 `finally` 改为 `remove_owned_instance()` 按 `launcherPid` 条件删除；`stop_for_switch()` 先校验恢复参数再停进程；`history.py` `codex_safe_args()` 正确解析 `resume` 子命令后选项并对未知选项 fail-closed 返回 `None`；`dormancy.py` `tools_only` 严格按白名单拒绝附着式内联参数。
    - Swift 与 UI：`Web.swift` 引入 `navigationGeneration`/`loadedGeneration` 代次，校验 `scrollTo` 无错才放行截图并在 `takeSnapshot` 完成回调复核代次防旧图覆盖；`Render.swift` 缓存键补入版本号 `v2`、`st_dev`/`st_ino`、纳秒 `mtime`/`ctime`；`Lid.swift` 的 `stop` 与 `restore` 均仅在明确 `disabled == false` 时删除 `owned`；`main.js` 仅同版本 `page` 翻页复用 `deck`；`scroll.js` 新增 `disposeSplit()` 释放前取消防抖回调；`todos.js` + `todo_store.js` 读失败停写、历史移回防复活已彻删卡片、编辑/删除按 `id`/`sent`/`text` 基准冲突停写。
  - **全量验证**：全仓库所有代码文件均 `<= 20,000` B（`git diff --check` 通过）；`bash tests/run.sh`（263 symbols / 47 files、全部 32 项 `.cjs`、10 项 Python、Swift `test_lid.py` 与 `install_check.py`）100% 通过；`herdr-app check mods/studio` 与 `mods/studio-home` 通过；6 个 Swift 工具 `-O` 零警告。

- **2026-12-25 21:09:22 +08:00** 三种主 Agent 均可派发和复用三种 Herdr helper。改动在 ../ferret/docs/skills/herdr-helper/scripts/launch.py:103，Studio 代码未改。已同步安装包和共享技能，t2s 只读预检通过，测试及备份见 ../ferret/HANDOFF.md。

- **2026-12-25 20:54:08 +08:00** 首轮修复引入 `mods/studio/runtime/launcher_ops.py` 为安装依赖，t2z 复审见上。
- **2026-12-25 20:17:06 +08:00** main 已推送 aa89aa8，排序和分支功能已合入，两个分支与工作树已清理。见 log/closed-branches/，旧缓存截图已清除。
- **2026-12-25 01:05:06 至 20:14:16 +08:00** main 已合入分支隔离与共享工作树（3402e9b → 4281465）、关闭与恢复（2a739c9，SLEEP.md）、排序动效（e434421，tests/workspace_order.cjs）、待办卡堆与草稿（53c6d7c、787a7ed，TODOS.md）。侧栏回归 `node tests/sidebar.cjs`。
