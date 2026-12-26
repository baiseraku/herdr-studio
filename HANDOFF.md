# Herdr Studio 交接记录

最后更新 **2026-12-26 14:21:31 +08:00**

## 状态快照

- **2026-12-26 14:21:31 +08:00** 本地 main 已从 9dc602b 快进到功能提交 9fbfc99，从 main 热安装完成，未推送。接手运行 `git status -sb && git log -2 --oneline main && herdr-app status`。安装更新 18 个文件，原文件备份在 `~/.config/herdr-app/backups/studio-install-3058e57c9e594b40b4c1fa724b2260bd`。462 个安装文件逐字节比对一致，5 个工具可执行，安装版 studio、studio-home、studio-menu 均通过 `herdr-app check`。安装前后同为 Studio 布局、7 个工作区、10 个标签、3 个终端，焦点未变，无窗口错误。远程行为已做隔离回归，尚未连接实际服务器做端到端验证。

- **2026-12-26 14:19:59 +08:00** 准备合入本地 main 并热安装。接手执行 `git status -sb && git worktree list`。feat/多媒体预览 与 main 同在 9dc602b，main 工作树干净，运行中 Studio 的已跟踪模块文件与 main 一致。计划快进，保持当前窗口和终端，不推送。

- **2026-12-26 14:17:56 +08:00** 收尾。当前代码通过 `bash tests/run.sh`、两个 Herdr 模块检查、隔离安装和回滚、`git diff --check`。改动代码最大 17,696 字节。工作树未提交、未推送或热装。接手运行 `git status -sb`，核对 7 个新增文件。远程仅使用本地模拟，真实远端和实际 CLI 布局待验证。重点检查带空格的链接、只读镜像、临时断线后重试及子终端。原生远程仍须终端显示路径。

- **2026-12-26 14:17:12 +08:00** t43 的 6 项审查意见已在 feat/多媒体预览 工作树修复。接手先运行 `git status -sb && git diff --check`。自动标签的 replyRoot 在点击后保留。transfer_io.py 按目录描述符逐层打开，本机和原生远程从已验证的内容预览和刷新。reply_files.py 限制远程带空格的路径边界，修正 URL 和中文标点；runtime/reply.py 检查截屏和输入区域并复用不依赖休眠资格的进程匹配。reply.js 查询失败最多重试两次。见 [文件预览](README.md#文件预览)。
  - 首轮完整回归 log/reply-fixes.log 已通过。新增无独立窗格的子终端、结构化新轮次和手动远程快照校验后，最终复跑通过，见 log/reply-fixes-final.log。安全用例见 tests/test_remote_reply.py。

- **2026-12-26 14:10:57 +08:00** 独立审查已完成，`hc read --lines 40 t43` 核对 Codex helper 结论。建议先修复两项高风险再合并。以下位置均在 mods/studio/。本轮仅更新交接，无代码修改或热装。
  - 高风险。reply_files.py:39–46 将普通正文拼入远程路径，Ferret list 和 hc exec 都可能带出文字。远程只接受边界明确的含空格路径。reply_stat.py:9–20 扫描后的父目录替换会绕过原生远程实际读取的目录限制，见 mirror.py:173–187、transfer_io.py:21–22。读取时需要从工作区根逐段拒绝符号链接，复核本地刷新，并补隔离测试。
  - 中风险。runtime/reply.py:68–90 截屏混入上一轮或草稿，:136 复用 runtime/dormancy.py:57 排除了有 parent 的子终端。reply.js:46–52 失败也记为已处理。低风险。reply_files.py:21,32–46 URL 逗号后误识别，紧邻中文、全角标点漏报。主会话复核路径候选和旧轮残留。helper 的 8 项 Python 测试、4 组 JS 测试和导入检查通过，未接真实远端。接手先用 `python3 -B tests/test_remote_reply.py` 补跑远程回归，确认查询不含正文、读取不能越界。

- **2026-12-26 14:08:04 +08:00** 已用 herdr-helper 启动独立 Codex 审查 review-reply-files（t43，sent、started、logged 已确认）。范围为 `git status -sb` 中的自动预览改动及新增文件，保持只读。接手在任务结束后用 `hc read --lines 40 t43` 核对结论。

- **2026-12-26 14:06:24 +08:00** 对话自动预览已覆盖 Ferret 镜像和 Herdr 原生远程，更新了 [使用说明](README.md#文件预览)。当前 feat/多媒体预览 工作树未提交、合并、推送或热装。接手运行 `git status -sb && git diff --check`，注意新增的 mods/studio/reply_stat.py 和 tests/test_remote_reply.py。
  - Ferret 按绑定和 cache 子目录解析链接，最多查 8 个远程目录，选中后才读取文件。原生远程通过 hc get/read 复核会话并读取可见路径，hc exec 调用远端 Python 3 批量校验，二进制预览按需取快照，翻页复用。同一文件再次被提及且仍处于自动预览时会刷新。原生远程无法还原仅显示标题的隐藏链接。
  - `bash tests/run.sh` 全部通过（log/reply-remote-full.log）。调整同文件刷新、超时与提示后重新通过两个 herdr-app check、导入检查、reply、slides、preview_watch、本地和远程 Python 用例、隔离安装及回滚。修改代码最大 17,684 字节。远程使用本地模拟，未连接真实服务器。实机验证时用镜像内缓存与远端同名但内容不同的 PDF 对照，并检查原生远程输出路径后中栏的远程标签、翻页与刷新。

- **2026-12-26 14:01:49 +08:00** 继续扩展对话文件到 Ferret 镜像及 Herdr 原生远程。镜像复用 mirror.py 的绑定校验、目录列表和只读快照，原生远程按机器读取终端屏幕并批量校验路径，补齐图片、PDF 等按需快照。接手从 `git status -sb` 和 mods/studio/reply.js 开始。

- **2026-12-26 13:59:43 +08:00** feat/多媒体预览 工作树收尾，未提交、合并、推送或热装。接手执行 `git status -sb && git diff --check`，注意新增 reply.js、reply_files.py、runtime/reply.py 和两份测试。最终 `bash tests/run.sh` 通过（log/reply-final.log，268 个导入符号、49 个 JS 文件、隔离安装及回滚），`herdr-app check mods/studio && herdr-app check mods/studio-home` 通过。修改和新增的代码最大 17,589 字节。
  - `python3 -B .cache/reply-integration.py` 用真实 Herdr Core 的临时终端、模拟的三种 CLI 输出及隔离会话数据测试 Python 入口。agy 的纯路径、Codex JSONL 和 mcode SQLite 中蓝字背后的编码路径均指向同一份中文带空格文件，见 log/reply-integration.log。标签顺序、草稿保护、过期响应与关闭去重由 tests/reply.cjs 验证。待实窗验证时，先保存草稿并确认其他并行分支的安装状态，安装目标版本后检查三种真实对话回复结束时中栏出现对应标签、手动选中的文件不被替换。

- **2026-12-26 13:58:50 +08:00** 本地对话自动预览接入完成。接手先跑 `node tests/reply.cjs && /usr/bin/python3 -B tests/test_reply_files.py`。mods/studio/reply.js 以当前终端和回合状态触发，runtime/reply.py 复核地址、创建时间、目录及受管进程，reply_files.py 验证路径，documents.js 将文件放入已有标签栏。每轮最多 8 个，保留最近 12 个自动标签，编辑和传输受保护。自动 HTML 为静态，手动打开和 ⌘ 点击保留。当前仅非镜像的本机对话，agy 及未取得原文时只读当前屏幕，避免历史读取向 TUI 发送滚动。见 [使用说明](README.md#文件预览)。
  - 首轮完整测试在沙箱内被休眠进程校验拦住 3 项，沙箱外全部通过（log/reply-full.log）。真实 Core 试验用 .cache/reply-smoke.py 启动自退的模拟 agy 终端，验证 terminal.read 及实际 Python 入口解析项目内 README.md。未改运行中的安装。

- **2026-12-26 13:51:27 +08:00** 在 feat/多媒体预览（9dc602b）实现对话文件自动预览。现有 mods/studio/link.js 只处理手动点击。计划复用 runtime/dormancy.py 的终端身份匹配，对 Codex 和 mcode 读取对应回复的原始链接，对直接输出的地址使用 Herdr Core 的 terminal.read。接手从 `git status -sb` 和 mods/studio/documents.js 开始。尚未安装。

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

- **2026-12-25 21:41:45 +08:00** t2z 两轮审查后的修复已通过全量回归、模块检查、Swift 优化编译，后续提交为 06ac49a。涵盖私有路径和 O_NOFOLLOW 校验、镜像缓存、Git 分支与工作树所有权校验、runtime 实例归属与切号恢复、网页与幻灯片缓存隔离、合盖保护和待办冲突。见 mods/studio/private_names.py、transfer_io.py、mirror.py、agent_branch.py、runtime/launcher_ops.py、todo_store.js、tests/todos_sync.cjs。

- **2026-12-25 21:09:22 +08:00** 三种主 Agent 均可派发和复用三种 Herdr helper。改动在 ../ferret/docs/skills/herdr-helper/scripts/launch.py:103，Studio 代码未改。已同步安装包和共享技能，t2s 只读预检通过，测试及备份见 ../ferret/HANDOFF.md。

- **2026-12-25 20:54:08 +08:00** 分支 `fix/bug修复和优化` 首轮全仓库 Bug 修复与高/中高收益性能优化完成（新增 `mods/studio/runtime/launcher_ops.py` 并纳入 `install.py` 强依赖），全量测试通过后交由 `t2z` 独立审查并完成两轮收尾加固（见上条）。

- **2026-12-25 20:17:06 +08:00** main 已推送至 aa89aa8。工作区排序（e434421）和 feat/分支功能优化（2a739c9）均已合入 origin/main，已删除两个本地分支及工作树。运行 `git branch -a && git worktree list` 核对。Studio 的工作树登记已清空，关闭历史仍在。项目 .cache/ 已清空，旧记录中的缓存截图已清除。分支日志见 log/closed-branches/ 下对应提交短号。

- **2026-12-25 17:26:56 至 20:14:16 +08:00** 已合并工作区命名、置顶、排序与动效（e434421）及 Git 管理双页签、关闭重开与行高亮（2a739c9）。保留分支和含忽略文件的目录，不提供删除或迁移。见 [SLEEP.md](SLEEP.md)、tests/workspace_order.cjs、tests/branch_menu.cjs，旧日志 log/workspace-motion-full.log 与 log/close-only.log。原实窗与模拟验证已通过，缓存已清除。工作区启动按机器、目录与新 ID 匹配，排序仅存在 Studio，原生自定义名优先。旧安装备份目录后缀为 90997089ae264ec491d72c3be6f8f9e4、b7d7c474735d41079bdb084d981262d3、f0496f15332642f2b6fae0638f1a7fc5、5690bc41088942b6b7609dd0f53f7f9e、59c39347b31046899c35f90ca4d4d9a4。

- **2026-12-25 12:12:00 至 17:19:11 +08:00** 待办卡堆、拖放、长文本、7 天归档实现及验证（2deab0e → 53c6d7c）见 TODOS.md、tests/todos.cjs 和 log/todo-{stack,horizontal,flow,edge-full}-tests.log。每 Agent 独立 Git 工作树、共享分支及无占用干净目录回收（3402e9b → 4281465）见 mods/studio/agent_branch.js、agent_branch.py 和 log/{branch-only,agent-branch,shared-branch}-tests.log。均已合入 main 并热装。

- **2026-12-25 01:05:06 至 01:32:55 +08:00** `fix/per-agent-branches` 合入 `main`（2709e7c）并热装；待办与工作区共用 `frame.js` 高亮、⌘Enter 保存与草稿粘贴（787a7ed）。日志：`log/agent-branches-final.log`、`log/todos-draft.log`。
