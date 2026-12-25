# Herdr Studio 交接记录

最后更新 **2026-12-25 12:12:00 +08:00**

## 状态快照

- **2026-12-25 12:12:00 +08:00** 分支 `feat/todo-cards`（基于 `main` `f4a5092`，worktree `herdr-studio-todo-cards`）完成待办卡片改造，未安装、未合并、未推送：
  1. 新增 `mods/studio/todo_motion.js`：真实堆叠卡片 + `spring` 景深上浮/下沉 + 翻页顶卡抽飞离场；`Popup` 限宽换行悬停预览（长 ASCII 串插入 `\u200b` 折行）；侧边抛飞 `ease-in` 删除动画与展开态 `47→0` 槽位收拢；`todoBudget()` 动态计算工作区与待办高度比例。
  2. `mods/studio/side.js` 统计工作区自然高度并用 `sidebar-main` 监听可用高度通知 `todoPanel`。
  3. `mods/studio/todos.js` 与 `todo_drop.js`：默认收起单卡堆叠，点标题上推展开全部（超出保底滚动）；编辑器增高（`rows: 6`、`textareaH >= 108`）并在展开态原地增高；拖入成功自动从待办移除、播抛飞动画并移入「历史待办」（失败/拦截保留原卡）；历史待办保留 7 天，启动与运行中自动彻底删除（副标题显示剩余天数）。
  4. 更新 `tests/todos.cjs` 与 `TODOS.md`。

- **2026-12-25 01:32:55 +08:00** 待办与工作区通过 mods/studio/frame.js 共用整行高亮和分隔线，替代先前 32 高的标题。运行 `node tests/todos.cjs && node tests/sidebar.cjs`。独立预览 .cache/todo/row-top.png 与 aligned-card.png，完整测试 log/todo-rows.log 通过，已热装并检查，备份见 log/todo-rows-install.log。

- **2026-12-25 01:29:47 +08:00** 待办标题保持 32 高，高亮上方留 6、下方留 5。运行 `node tests/todos.cjs`。已热装，完整测试 log/todo-hover.log，备份 log/todo-hover-install.log，独立高亮预览 .cache/todo/hover-card.png。

- **2026-12-25 01:27:42 +08:00** 待办编辑器单独绑定 ⌘ Enter，普通回车换行。Herdr 实窗验证两行文字生成一张卡，已移除测试卡。图标中心各距边缘 20，正文与图标区域间隔 8，删除提示左内边距 14。运行 `node tests/todos.cjs`。已热装，完整测试见 log/todo-icons.log，备份见 log/todo-{key,spacing,icons}-install.log。独立窗口预览见 .cache/todo/{normal,confirm}-card.png。

- **2026-12-25 01:21:04 +08:00** main 已从 dfa470c 快进合并 feat/sidebar-todos 的 787a7ed，随后按要求改成[拖放只填入输入框](TODOS.md)并热装，未推送。运行 `node tests/todos.cjs`。todo_drop.js 在目标分屏聚焦、身份和状态复核后调用 terminal.paste，不再提交或归档。换行和控制字符合并为空格。暂用系统剪贴板，仅恢复未被替换的纯文本。旧版已发送记录可移回待办。
  - 全测与检查见 log/todos-draft.log，本机备份见 log/todos-draft-install.log。热装后窗口无报错，活动对话不变。填入与焦点切换使用模拟测试，未改动真实 Agent 草稿。
- **2026-12-25 01:16:16 +08:00** 初版使用独立 GPUI 子视图和原生过渡。模拟 1000 次移动仅请求 34 次局部刷新，翻卡未查询对话。全测 log/todos-final.log，动画采样 .cache/todo/frame*.small.png，备份 log/todo-install.log。隔离接收端验证过的自动发送路径现已移除。测试窗口和隔离 Core 已关闭。

- **2026-12-25 01:14:25 +08:00** main 已从 180c5f9 快进合并 fix/per-agent-branches 至 2709e7c，并运行 `python3 -B install.py` 热更新。未推送。接手先执行 `herdr-app status` 核对 Studio 和 errors。已运行的 Agent 保持原工作目录，切换右下角分支后可用「复制路径」告知 Agent。

- **2026-12-25 01:10:50 +08:00** 修复已通过自动化验证，未安装到运行中的 Studio，未合并或推送。接手在本工作树执行 `node tests/worktrees.cjs`。用法见 [切换 Git 分支](README.md#切换-git-分支)。

- **2026-12-25 01:05:06 +08:00** 从 main 的 180c5f9 创建 fix/per-agent-branches。独立工作树位于 herdr-studio-fix-per-agent-branches，原目录另有开发中的改动。接手先执行 `git status -sb`。

## 目标与决策

- **2026-12-25 01:05:06 +08:00** 同一工作区的 Agent 对话要能独立选择 Git 分支。原来的 mods/studio/branches.js 对共同目录执行 git switch。计划复用 worktrees.js，让右下角和变更面板读取对话所选工作树。Herdr 不能更改已启动进程的工作目录，需明确告知用户目标路径。

## 完成记录

- **2026-12-25 01:10:50 +08:00** branch_status.js 按工作区、机器、目录、标签、分屏和终端记住选择。branches.js 对本机及原生远程 Agent 复用或新建工作树，worktrees.js 核对原仓库、目标引用与工作树归属。review.js 和 changes.js 同步显示真实工作树的变更。普通 Shell 和 Ferret 镜像保留原地切换。
- **2026-12-25 01:10:50 +08:00** `bash tests/run.sh`、`herdr-app check mods/studio` 和 `git diff --check` 通过。日志 log/agent-branches-final.log。临时 Git 仓库实测两个对话、分屏、失效引用、工作树删除恢复、未提交内容保护和远程跟踪。界面点击及原生远程路由为模拟。实窗验证时从同一目录的两条 Agent 对话选择不同分支，来回切换后核对底栏和变更面板。复制路径可告知现有 Agent 工作位置。

- **2026-12-25 01:14:25 +08:00** 合并后全测及源码、安装版 `herdr-app check` 通过。比对 439 个源码、配置和图标文件一致。安装前后 9 工作区、16 标签、7 终端与焦点不变，Studio 未报告错误。证据在 herdr-studio-fix-per-agent-branches 下 log/main-2709e7c.log、log/install-main-2709e7c.log 及 .cache/main-2709e7c/。安装前备份 ~/.config/herdr-app/backups/studio-install-7b0130ae36ce46c6bf0b90bd2b878b53。未在运行中的对话切换分支。
