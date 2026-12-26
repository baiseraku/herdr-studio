# Herdr Studio 交接记录

最后更新 **2026-12-26 14:54:12 +08:00**

## 状态快照

- **2026-12-26 14:54:12 +08:00** `3aaf0ac` 已快进合入本地 main 并热安装，未推送。右键「生成标题」只处理选中的空闲受管对话，不改自动开关，Herdr helper 只接受手动生成。更新 10 个文件，备份 ~/.config/herdr-app/backups/studio-install-4db90d0ddb354f3695518d2273dac7d1。校验 467 个文件和 5 个工具，三个已安装模块检查通过。安装前后 7 个工作区、10 个标签、3 个终端和焦点一致，0 个应用错误。复测运行 `node tests/titles.cjs && node tests/popups.cjs`。未用真实对话调用第三方 API。

- **2026-12-26 14:53:25 +08:00** 在 `feat/自动更新会话标题` 增加对话、窗格和子助手右键「生成标题」，复用状态栏队列及 API 配置，可单次生成。自动生成在前端和运行时按父子关系、模板和 helperOptions 排除 Herdr helper，保留为标签也不自动发送。`bash tests/run.sh` 全部通过，见 log/title-menu-suite.log。Herdr 源码模块和 .cache/title-menu-smoke 合成弹窗检查通过。接手从 `git -C ../herdr-studio status -sb` 核对本地 main 后合入安装。

- **2026-12-26 14:38:47 +08:00** 自动标题补充功能 `7df929d` 已合入本地 main 并热安装，未推送。「设置 → 自动标题」可选自动识别、Chat Completions 或 Responses，测试连接仅发送固定示例，不保存配置。`bash tests/run.sh`（log/titles-responses.log）、源码和安装版 Herdr 模块及 .cache/settings-smoke 表单加载通过。只更新两份文件，原件在 ~/.config/herdr-app/backups/studio-install-7ee7ff31752f442d8d48b82a00c32b04。466 个文件及 5 个工具已核验，7 个工作区、10 个标签、3 个终端和焦点不变，窗口无报错。接手运行 `git status -sb && node tests/title_settings.cjs`。仅做本地回环测试，实际 API 未调用。

- **2026-12-26 14:37:11 +08:00** 在 `feat/自动更新会话标题` 基于 4a1b716 添加 Responses 和「测试连接」。原有配置默认按完整路径识别协议，自定义路由可手选。`node tests/title_settings.cjs && node tests/titles.cjs && /usr/bin/python3 -B tests/test_titles.py` 通过，含 10 项 Python 测试、真实 JS 到 Python 调用与回环服务，使用合成数据。接手运行 `bash tests/run.sh`。

- **2026-12-26 14:29:32 +08:00** 自动标题功能提交 `bd1870e` 已从 58c81d3 快进合入本地 main，已从 main 热安装，未推送。接手运行 `git status -sb && git log -2 --oneline main && herdr-app status`。合并版全量测试通过，见功能工作树 log/titles-main-suite.log。更新 10 个文件，6 个原文件已备份到 `~/.config/herdr-app/backups/studio-install-8719180bde4c462db814f3347b1312a3`。逐字节验证 466 个文件、5 个工具执行权限及安装版 studio、studio-home、studio-menu 加载均通过。安装前后 Studio 布局、7 个工作区、10 个标签和 3 个终端及焦点一致，窗口无错误。「设置 → 自动标题」当前关闭，未使用真实 API，使用说明见 [TITLES.md](TITLES.md)。

- **2026-12-26 14:27:32 +08:00** 正在将自动标题整合到本地 main 58c81d3。安装器同时保留文件预览和标题依赖，合并两份交接记录。接手执行 `git status -sb`，复测合并结果后快进 main 并热安装，不推送。

- **2026-12-26 14:25:18 +08:00** t44 审查的 5 个问题均已修复。设置在开启前验证版本，关闭并改地址时先等原生开关生效，Python 发送前核对配置版本并在截断前过滤完整密钥。复用受管会话扫描，身份标记只存在内存，同一终端切换会话时在发现变更后清除旧标题。最新一轮未写完时最多重读两次，不发送不完整轮次。用法见 [TITLES.md](TITLES.md)。接手执行 `git status -sb && bash tests/run.sh`。全量测试通过（log/title-review-fixes.log），含 8 项标题 Python 用例、设置写入冲突与延迟、侧栏队列、休眠、隔离安装和回滚。合成状态栏与登记扫描联调通过。`herdr-app check` 在 mods/studio、mods/studio-home、.cache/settings-smoke 通过，`git diff --check` 和文件大小核验通过。未热装、提交或推送，未连接外部 API。实际窗口与真实服务待验证。

- **2026-12-26 14:08:04 至 14:18:18 +08:00** t43 审查文件预览，t44 审查自动标题。两项功能分别在 13:51:27 和 13:53:33 启动。自动标题默认关闭，在「设置 → 自动标题」使用独立 API，覆盖受管 Codex 和 MiniMax Code 主对话，使用说明见 [TITLES.md](TITLES.md)。14:02:32 首版测试及 14:14:30 菜单改版测试通过，见 log/titles-all.log 和 log/title-settings-suite.log。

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

- **2026-12-25 01:05:06 至 20:14:16 +08:00** 早期交付已合入 main。分支隔离与共享工作树（3402e9b → 4281465）、关闭与恢复（2a739c9，见 SLEEP.md）、工作区排序与动效（e434421，见 tests/workspace_order.cjs）、待办卡堆与草稿（53c6d7c、787a7ed，见 TODOS.md）均有回归测试。侧栏测试入口为 `node tests/sidebar.cjs`。已清理的旧截图不作为当前证据。
