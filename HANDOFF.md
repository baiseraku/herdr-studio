# Herdr Studio 交接记录

最后更新 **2026-12-27 13:54:18 +08:00**

## 状态快照

- **2026-12-27 13:54:18 +08:00** `feat/studio-chat-gui` 的 GUI 工作已整理为可提交状态。`bash tests/run.sh` 全部通过，包含 GUI 对话、模型菜单、待办拖入、安装检查和回滚测试。当前 GUI 文件及未提交改动待提交并推送到远端同名分支，随后本地切回 `main` 并删除 GUI 分支。

最后更新 **2026-12-27 14:00:00 +08:00**

## 状态快照

- **2026-12-27 14:00:00 +08:00** feat/studio-chat-gui 继续在本地热装，未合入或推送。AGY 欢迎页没有会话 ID 时，经过欢迎页校验即可进入 GUI，真实 t4y 只读快照返回空历史和有效 token。对话文件链接接入 Studio 预览跳转。排队区为窄卡片、边框分隔、顶部圆角、底部直角并贴住输入框，输入框自身保留圆角。发送按钮移除文字，空闲用纸飞机、运行中插队用向上箭头，消息头不再显示“你”。专项测试、安装版检查和 `git diff --check` 通过。未做真实 AGY 首条投递、中文输入法、鼠标拖入和手机联测。

## 状态快照

- **2026-12-27 13:32:38 +08:00** feat/studio-chat-gui 继续在本地热装，未合入或推送。模型和思考强度请求现在三种 Agent 都会在运行中登记，当前轮次结束后自动打开原生菜单，界面显示旧值到新值。工具行去掉“完成”和耗时，仍保留工具名称、目标、失败与排队状态。排队暂存条比输入框窄 56 点，改为直角并紧贴输入框。轮询不会替换有草稿、附件或暂存消息的编辑器。de-slop 清理了重复说明和工具装饰分隔线，宽屏内容最大 960 点居中。图片附件只显示缩略图和右上角删除按钮。
  - 相关专项测试通过，完整回归仍在运行，日志 `log/gui-final-suite.log`。安装版最近同步到 `~/.config/herdr-app`，备份 `studio-install-76cfcd1abc6b475285f528f5dabb7027`。实窗截图 `.cache/chat-layout-final.png`。未做真实中文输入法、鼠标拖入和手机接续联测。

## 状态快照

- **2026-12-27 13:26:27 +08:00** feat/studio-chat-gui 继续在本地热装，未合入或推送。按 de-slop 清理聊天页重复说明、工具耗时和装饰分隔线，工具保留具体名称、目标和结果。宽屏对话内容最大 960 点并居中，底栏仓库分支在左、GUI/TUI 在右。模型与思考强度入口读取 Codex/MCode 原生菜单，`/` 命令和 `$` 技能补全保留。排队消息现在是输入框上方独立暂存条，进入历史逐条清除，不再撑高输入框。轮询遇到会话身份变化时保留已有草稿、附件和暂存消息。图片附件只显示缩略图和右上角删除按钮，普通文件保留文件名。截图见 `.cache/deslop-before-desktop.png`、`.cache/deslop-final-desktop.png`、`.cache/chat-layout-final.png`。安装版 `herdr-app check` 通过，最近备份 `studio-install-fd04417b482742b696c7fbbbf73fad84`。
  - `node tests/chat_menu.cjs`、`node tests/chat.cjs`、`node tests/status_bar.cjs`、`python3 -B tests/test_chat.py` 与 `bash tests/run.sh` 通过，最后完整日志 `log/gui-final-suite.log`。尚未做真实中文输入法、鼠标拖入和手机接续联测。

## 状态快照

- **2026-12-27 13:18:43 +08:00** feat/studio-chat-gui 继续在本地热装，未合入或推送。底栏已改为仓库分支在左、GUI/TUI 滑块在右。聊天页新增模型与思考强度入口，读取 Codex/MCode 原生菜单，`/` 命令补全和 `$` 技能补全，发送后暂存框显示排队消息并按历史事件逐条清除。工具完成耗时已移除，保留调用名称、目标、结果和失败原因。`node tests/chat_menu.cjs`、`node tests/chat.cjs`、`node tests/status_bar.cjs`、`python3 -B tests/test_chat.py`、`bash tests/run.sh`、两处 `herdr-app check` 通过。安装版与工作树 chat.js/chat_menu.js 一致，实窗截图 `build/studio-chat-v4.png`。仍未做真实中文输入法、鼠标拖入和手机接续联测。

## 状态快照

- **2026-12-27 12:28:54 +08:00** feat/studio-chat-gui 工作树热装，未合入或推送。接手 `git status -sb && herdr-app status`。见 README、TODOS.md。chat_activity.js、runtime/chat_events.py 按事件展示工具摘要、等待与排队、模型和上下文。会话完成收起进度，持续追加按首条事件 ID 保持展开。chat.js 修复主动发送跟随与待办拖入，ChatPaste.swift 使用私有临时 PNG 路径。runtime/history.py 兼容 MCode 工作区前缀。t4p 旧版拒发、新版只读预检通过。t4q/t4r 缺 mcode，未收到任务已退出。runtime/launcher_ops.py 给缺命令的 MCode 子进程补充 NVM 数字默认版本，t4s/t4t 已核对 DeepSeek-Flash-1214。
  - 实窗见 build/studio-chat-v3.png。安装目录备份 studio-install-d8ed4928a33e492f9407104c0ba7fe47、cbd7fe2c30de4241bf0ef07518a3231e、5a42ce1040fd4a329108ab2ed1e5fde7、b64dc2484e9b43248f66c52f3280f1a4、db44c447ea104fafbf50e2672fcc8019（同前缀）。全测 log/gui-v3-suite.log 通过，追加测试 node tests/chat_todo.cjs、tests/chat.cjs、python3 -B tests/test_chat.py 通过，命名剪贴板 PNG/TIFF 转换和权限已验。待真实输入法、鼠标拖入、投递和手机接续联测。CLI 未记录的细节不作猜测。

- **2026-12-27 12:09:09 +08:00** feat/studio-chat-gui 在 df6786f 上更新聊天页，已热装，未合并或推送。运行 `git status -sb && herdr-app status`。见 mods/studio/chat.js、chat_view.js、runtime/chat.py 与 README。回车发送或插队，Shift+回车换行。每个会话留存草稿和滚动位置，新增复制代码、引用、文件路径及历史分页。投递确认前保留草稿，拒绝审批框和非空输入。检查身份与状态，working/idle 用 hc send --if，done 无对应条件，交给 Core 防审批误答。CLI 决定何时处理追问，避免手机同时输入或换会话。
  - 473 个安装项核对通过，备份 ~/.config/herdr-app/backups/studio-install-41bb0d434d954db4b93ff4b8fc866064。实窗 GUI→TUI→GUI 保持底部和焦点，无报错，见 build/studio-chat-v2.png。node tests/chat.cjs、python3 -B tests/test_chat.py、源码与安装版模块检查通过。t4m 工作中、t4n 空闲只读预检通过，三种状态的 hc 参数用隔离服务验证。全量 bash tests/run.sh 通过，含隔离安装和回滚（log/gui-v2-final.log）。最大变更代码 15,043 字节。待用独立测试会话手动验证中文输入法、历史中段返回、拖放和实际发送，确认手机仅收到一次。

- **2026-12-27 06:35:47 +08:00** 本地 feat/studio-chat-gui 初版已备份热装，未合入 main、未推送。接手运行 `git status -sb && herdr-app status`。底栏滑块和 `herdr-app do studio.toggle-chat` 切换当前分屏。入口 `mods/studio/chat_mode.js:8`、`mods/studio/chat.js:219`、`mods/studio/runtime/chat.py:1`，用法见 README。当前 Codex 实窗 GUI→TUI→GUI 焦点和终端保持，零窗口错误，截图 build/studio-chat-preview.png。466 个安装项比对及三模块检查通过，初次备份 ~/.config/herdr-app/backups/studio-install-1dff89e9192f4d1eab3b2a9c19f08849，side.js 原件在 studio-install-04ae189754074454aa39b1fcf5b806fa。
  - t4n 独立审查完成，启动登记、turn_context 与终端状态栏确认 gpt-6.3-astra low。已按意见修复 agy 进程绑定、MCode 空白判定、草稿休眠保护、Codex 混合事件、快切重读。发送前检查空输入、身份和轮次，Core 只允许 idle。Core 不提供会话 ID 原子条件，仍应避免手机同时输入或换会话。审批用 TUI。
  - 全量 `bash tests/run.sh` 通过（log/gui-final.log），含隔离安装和回滚。真实 agy、mcode 各 4 份历史只读验证通过，hc 仅向隔离假服务验证参数。待用三种空闲测试对话分别从 GUI 发送后在手机接续，检查回复只入原会话一次、草稿和审批不被覆盖。未实测真实发送、手机联动或鼠标拖动。最大改动代码 18,084 字节。

- **2026-12-27 02:46:20 +08:00** 原有改动已提交到本地 main，07b14e1，未推送。分支 feat/studio-chat-gui 已快进到该提交，基线回归通过（log/gui-main-baseline.log）。GUI 从 layouts/studio.json:146 接入，初版完成后用 Herdr Codex gpt-6.3-astra low 独立审查。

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
