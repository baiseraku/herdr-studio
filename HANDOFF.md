# Herdr Studio 交接记录

最后更新 **2026-12-25 20:14:16 +08:00**

## 状态快照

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

- **2026-12-25 17:19:11 +08:00** 在临时仓库通过 `mods/studio/agent_branch.py` 的 `prepare` 实测创建并检出 `侧栏优化` 和 `功能/侧栏优化`，均通过。未在项目仓库创建测试分支。

- **2026-12-25 17:10:58 +08:00** 在 `main` 核对本地 `tets`（3402e9b）无独有提交，工作目录干净且无占用。已移除该工作树并用 `git branch -d` 删除本地分支。未创建合并提交，未操作远端。运行 `git worktree list && git branch -avv` 可复核本地仅剩 `main`（4281465），与 `origin/main` 一致。

- **2026-12-25 17:06:21 +08:00** 同分支共享目录随本次本地 main 提交交付，未推送。提交前复测模块导入、分支共享与回收、Shell 分支操作和对话启动均通过。接手运行 `node tests/agent_branches.cjs`。

- **2026-12-25 17:05:31 +08:00** 本地 main（3402e9b）已允许多个 Agent 从同一分支启动新对话，已热装，未提交或推送。接手运行 `node tests/agent_branches.cjs`。
  - 当前分支和已检出分支标记「共享目录」，共用文件、暂存区与未提交修改。启动前检查仓库身份、分支和提交。保留所有对话的占用记录，更新清理凭证。只有 Studio 创建的目录才参与合并后回收，仍需所有使用者退出且目录干净。
  - 全部 tests/*.cjs 通过，见 log/shared-branch-tests.log。安装版用真实临时 Git 仓库与模拟 Herdr 接口复测通过。源码及安装版 herdr-app check 通过，状态 errors 为空。备份 ~/.config/herdr-app/backups/studio-install-2a4f3b59fcc04c30a01d91a077959611。

- **2026-12-25 16:54:27 +08:00** Agent 分支隔离与合并后自动回收随本次本地 main 提交交付，未推送。提交前已复测模块导入、分支对话、Shell 切换和启动菜单。接手运行 `node tests/agent_branches.cjs`。

- **2026-12-25 16:53:13 +08:00** 本地 main（53c6d7c）已热装 Agent 分支隔离，未提交或推送。接手执行 `node tests/agent_branches.cjs`。此项取代上一条中 Agent 直接切换分支的行为。
  - 工作区「＋ → 选择分支」或 Agent 底栏「仓库 ｜ 分支」选好分支与 Agent 后，通过 tab.new 或 space.new 以对应目录启动新对话。现有进程留在原目录。普通 Shell 保留原地切换。Ferret 镜像需到仓库所在机器上启动。
  - mods/studio/agent_branch.js 管理对话与定时检查。agent_branch.py 在仓库所在机器创建目录，校验 Git 元数据与 Studio 登记，每分钟仅回收确实已并入主分支且无占用、无本地修改及未跟踪或忽略文件的目录。保留所有 Git 分支。操作见 README.md。
  - `bash tests/run.sh` 通过，见 log/agent-branch-tests.log。最后修正异常视图及程序识别后，相关 8 组检查通过。安装版以模拟 Herdr API 和真实临时仓库复测通过，远程路径在本机模拟。源码与安装版 herdr-app check 通过，运行状态 errors 为空。9 个模块与本机安装一致，备份 ~/.config/herdr-app/backups/studio-install-31504857e41f40c790158d61d66afddf。

- **2026-12-25 16:44:42 +08:00** 本地 main（53c6d7c）已移除 Studio 的工作树选择、创建和启动功能，已同步本机，未提交或推送。复测运行 `node tests/branch_menu.cjs`。
  - Agent、终端直接在选中仓库切换或创建分支，同一目录的对话共用分支。每个对话仍单独记录仓库，旧路径不再生效。底栏和变更面板跟随真实检出，保留覆盖冲突和分支占用保护。没有修改用户的 Git 工作树。
  - `bash tests/run.sh` 通过，见 log/branch-only-tests.log。源码和安装版 herdr-app check 均通过，运行状态 errors 为空。install.deploy 更新 9 个文件，按内容摘要移除 4 个旧版插件文件，备份 ~/.config/herdr-app/backups/studio-install-a3f70630ba51403bb5dc01a4c9bc651f。

- **2026-12-25 15:24:11 +08:00** 本次 main 提交修复了待办左侧阴影和横滑裁剪，已在本机热装。接手运行 `node tests/todos.cjs`。
  - Herdr 原生侧栏会裁掉工作区外边距。`layouts/studio.json` 将左侧 10px 移入侧栏，`side.js` 按内容区判断宽窄，`motion.js` 计入右侧固定留白。该机侧栏总宽 247px，内容保持 237px。右侧终端距窗口 12px。
  - `todos.js` 统一在全宽容器测量，防止滚动列表重复扣除边距。`todo_motion.js` 与 `todo_drop.js` 让滑出的卡片连同阴影完全离开窗口，向右删除止于侧栏右边界。隔离实窗用示例卡片模拟左右拖动、展开和删除，见 .cache/todo-stack/custom/edges.png，旧版见 .cache/todo-stack/edge-before/edges.png。
  - `bash tests/run.sh` 已在沙箱外通过（log/todo-edge-full.log）。源码和安装版 herdr-app check 均通过，运行状态 errors 为空。install.deploy 仅热更新 7 个文件，备份 ~/.config/herdr-app/backups/studio-install-df7cd2fb50e5496ea3466e0d458f6fa8。

- **2026-12-25 14:40:53 +08:00** 待办卡片修复随本次 main 提交交付。操作说明见 [TODOS.md](TODOS.md)，复测运行 `node tests/todos.cjs`。完整测试见本机 log/todo-flow-tests.log，提交前导入、待办与侧栏测试再次通过。

- **2026-12-25 14:30:22 +08:00** 本地 main（2deab0e）的待办动画与阴影修复已热装，未提交或推送。接手运行 `node tests/todos.cjs`。
  - `mods/studio/todo_motion.js` 在卡堆背后预置下一张卡。横滑时右侧卡边先缩进，再从背后露出。展开与收起复用原有卡片和图层顺序，位置与尺寸连续变化，正文全程保留。`todos.js` 删除时让后卡沿用原位置标识。卡堆、展开列表和历史列表均在底部预留 16px，左右裁剪范围各向外扩 6px。
  - 完整测试通过，见 log/todo-flow-tests.log。独立 Herdr 窗口示例数据的横滑和展开逐帧对照见 .cache/todo-stack/soft-shadow/proof.png，两张卡片测试见 .cache/todo-stack/pair-final/turns.png。两个脚本与安装版已比对一致，源码与安装版的 herdr-app check 均通过，运行状态 errors 为空。备份 ~/.config/herdr-app/backups/studio-install-babfb30d628d404e83dacf69e7ea9d34。

- **2026-12-25 14:15:36 +08:00** 本地 main（2deab0e）待办已改用右侧叠放、横向翻卡和逐张展开，已热装，未提交或推送。接手运行 `node tests/todos.cjs`。使用方式见 [TODOS.md](TODOS.md)。
  - `mods/studio/todo_motion.js` 让后卡从右侧逐层露出，每层有阴影。点击标题后当前卡片先上移，后卡从右侧 20px 处依次滑入跟随。`todos.js` 按当前卡片轮转展开顺序，不改本地存储顺序。`todo_drop.js` 将收起状态的正文左右拖动用于翻卡，六点把手用于拖入对话，避免翻卡误填。滚轮、触控板横滑和标题箭头均可切换。
  - 完整测试通过，见 log/todo-horizontal-tests.log。独立 Herdr 实窗用示例数据验证横滑、展开和侧滑删除，见 .cache/todo-stack/stagger/swipes.png 与 reverse.png。手势分流、短滑回弹、拖放填入经模拟验证，未向用户对话粘贴。三个脚本与安装版逐一比对一致，源码与安装版 herdr-app check 通过，运行时 errors 为空。备份 ~/.config/herdr-app/backups/studio-install-742aa24040af494c9ee5e696ecce7307。

- **2026-12-25 13:10:50 +08:00** 本地 main 的待办卡堆改为仅下方露出两张左右倾斜的后卡，每一层、编辑器和列表卡片均有阴影。已热装，未提交。接手运行 `node tests/todos.cjs`。
  - `mods/studio/todo_motion.js` 使用 GPUI PathBuilder 旋转后卡轮廓并复用路径，翻页只从下方进出。`todos.js` 为展开列表与历史预留阴影空间。待办、侧栏、图标和导入测试均通过，独立 Herdr 窗口的正反翻页、删除和历史预览采样见 .cache/todo-stack/angled/sheet.png。
  - 安装前后 herdr-app check 通过，两个脚本逐一比对一致，运行时 errors 为空。备份 ~/.config/herdr-app/backups/studio-install-ae23bc3c0ca74fd588e3f9f561e0825d。

- **2026-12-25 12:36:15 +08:00** 本地 main（2deab0e）已修复待办动画、悬停预览和历史，已热装，未提交或推送。接手运行 `node tests/todos.cjs`，操作说明见 [TODOS.md](TODOS.md)。
  - `mods/studio/todo_motion.js` 以连续位置保持卡片身份，滚动时上下交叠，删除或成功填入后水平滑出再收起空位。预览行高使用 18px，数值会被 GPUI 解释为倍数。短预览随内容收窄，长预览最多 7 行，可滚动。
  - `todos.js` 在加号左侧提供历史入口，兼容旧的填入记录，手动删除也进入历史。从归档起计 7 天，启动和运行中均清理。旧版本已直接删除的内容无法回填。
  - `bash tests/run.sh` 通过，见 log/todo-stack-tests.log。独立 Herdr 窗口使用示例数据触发预览、正反翻页、删除与到期清理，见 .cache/todo-stack/final/sheet.png。拖放填入使用模拟测试，未操作真实对话。源码与安装版 herdr-app check 通过，status 的 errors 为空。
  - 通过 install.deploy 仅热更新 main.js、todo_drop.js、todo_motion.js、todos.js，已逐一比对。备份在 ~/.config/herdr-app/backups/studio-install-7490271916384f53a56b9fdb1e4f7f4b。

- **2026-12-25 12:12:00 +08:00** 分支 `feat/todo-cards`（基于 `main` `f4a5092`，worktree `herdr-studio-todo-cards`）完成待办卡片改造，未安装、未合并、未推送：
  1. 新增 `mods/studio/todo_motion.js`：真实堆叠卡片 + `spring` 景深上浮/下沉 + 翻页顶卡抽飞离场；`Popup` 限宽换行悬停预览（长 ASCII 串插入 `\u200b` 折行）；侧边抛飞 `ease-in` 删除动画与展开态 `47→0` 槽位收拢；`todoBudget()` 动态计算工作区与待办高度比例。
  2. `mods/studio/side.js` 统计工作区自然高度并用 `sidebar-main` 监听可用高度通知 `todoPanel`。
  3. `mods/studio/todos.js` 与 `todo_drop.js`：默认收起单卡堆叠，点标题上推展开全部（超出保底滚动）；编辑器增高（`rows: 6`、`textareaH >= 108`）并在展开态原地增高；拖入成功自动从待办移除、播抛飞动画并移入「历史待办」（失败/拦截保留原卡）；历史待办保留 7 天，启动与运行中自动彻底删除（副标题显示剩余天数）。
  4. 更新 `tests/todos.cjs` 与 `TODOS.md`。

- **2026-12-25 01:16:16 至 01:32:55 +08:00** 待办和工作区共用 frame.js 高亮，⌘ Enter 保存。主线 dfa470c → 787a7ed，拖放仅调用 terminal.paste 填入草稿，旧记录可移回待办。全测、实窗、热装通过，见 log/todo-{icons,hover,rows}.log、log/todos-draft.log 及 .cache/todo/。临时剪贴板仅恢复未被替换的纯文本，未改动真实草稿。

- **2026-12-25 01:05:06 至 01:14:25 +08:00** fix/per-agent-branches 从 180c5f9 快进合并至 main 的 2709e7c 并热装。本机和原生远程 Agent 用独立工作树，Shell 和 Ferret 镜像原地切换。分支隔离、工作树恢复、未提交保护、全测及安装检查通过。证据在 herdr-studio-fix-per-agent-branches 下 log/agent-branches-final.log、log/main-2709e7c.log、log/install-main-2709e7c.log 及 .cache/main-2709e7c/。备份 ~/.config/herdr-app/backups/studio-install-7b0130ae36ce46c6bf0b90bd2b878b53。
