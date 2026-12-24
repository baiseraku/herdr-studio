# Herdr Studio 交接记录

最后更新 **2026-12-25 01:10:50 +08:00**

## 状态快照

- **2026-12-25 01:10:50 +08:00** 修复已通过自动化验证，未安装到运行中的 Studio，未合并或推送。接手在本工作树执行 `node tests/worktrees.cjs`。用法见 [切换 Git 分支](README.md#切换-git-分支)。

- **2026-12-25 01:05:06 +08:00** 从 main 的 180c5f9 创建 fix/per-agent-branches。独立工作树位于 herdr-studio-fix-per-agent-branches，原目录另有开发中的改动。接手先执行 `git status -sb`。

## 目标与决策

- **2026-12-25 01:05:06 +08:00** 同一工作区的 Agent 对话要能独立选择 Git 分支。原来的 mods/studio/branches.js 对共同目录执行 git switch。计划复用 worktrees.js，让右下角和变更面板读取对话所选工作树。Herdr 不能更改已启动进程的工作目录，需明确告知用户目标路径。

## 完成记录

- **2026-12-25 01:10:50 +08:00** branch_status.js 按工作区、机器、目录、标签、分屏和终端记住选择。branches.js 对本机及原生远程 Agent 复用或新建工作树，worktrees.js 核对原仓库、目标引用与工作树归属。review.js 和 changes.js 同步显示真实工作树的变更。普通 Shell 和 Ferret 镜像保留原地切换。
- **2026-12-25 01:10:50 +08:00** `bash tests/run.sh`、`herdr-app check mods/studio` 和 `git diff --check` 通过。日志 log/agent-branches-final.log。临时 Git 仓库实测两个对话、分屏、失效引用、工作树删除恢复、未提交内容保护和远程跟踪。界面点击及原生远程路由为模拟。实窗验证时从同一目录的两条 Agent 对话选择不同分支，来回切换后核对底栏和变更面板。复制路径可告知现有 Agent 工作位置。
