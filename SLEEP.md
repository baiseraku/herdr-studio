# 对话休眠

在 Studio 左下角点「休眠」切换自动休眠。窄窗口只显示月亮图标。开启时按钮有底色。这个开关独立于底栏控制电脑睡眠的「防休眠」。

- 默认开启。受 Studio 管理的本机 Codex、Antigravity（agy）和 MiniMax Code（mcode）主对话在后台连续空闲 15 分钟后才会尝试休眠。切回前台、开始新任务、取消固定或重载布局后重新计时。当前标签的所有分屏均保留。
- 将鼠标移到侧栏的对话上，点行末月亮。点「固定」可一直保留该对话，点图钉可以取消固定。要立即休眠，请先切到其他标签，再从原对话的月亮菜单点「休眠」。
- 已休眠的对话显示月亮。选择标签会唤醒它，也可单击月亮在后台唤醒。恢复失败时核对原工作目录、历史文件及 Studio 安装，再点月亮重试。关闭标签会结束启动器。
- 休眠保留标签、终端、工作目录和已保存的历史。需要重新启动 CLI 和 MCP，工具内部的内存状态会丢失。需要保留 REPL 变量等临时状态时，请固定对话。合盖、退出应用和重启 Core 属于单独的系统行为。

## 关闭分支与保留对话

点右下角「仓库 ｜ 分支」打开 Git 管理。点分支右侧的「关闭」，该分支和同名远程跟踪分支立即从常规列表、搜索结果和新建对话菜单隐藏。当前目录仍在使用这个分支时，底栏显示「分支已关闭」。关闭只改变 Studio 的显示，不执行合并、切换、删除或终止对话。主分支 `main` 和 `master` 不提供关闭按钮。

点 Git 管理顶部「已关闭分支」，可按名称搜索。最近关闭的排在前面。点「重新打开」恢复显示，点「分支列表」回到常规列表。若分支已在 Git 中删除，可点「移除记录」。同一仓库的工作树共享关闭记录，不同机器和仓库分别保存。

实际合并或删除分支可交给 Agent。Studio 仍每分钟检查一次自己创建的工作树。仅当所有关联对话和终端都已结束、提交已并入本地主分支、目录干净且无进程占用时，才会自动回收工作目录，保留 Git 分支。目录中有改动、未跟踪文件或忽略文件时会保留目录。

## 安装

1. 在 Studio 仓库运行 `python3 -B install.py`，安装 `mods/studio/runtime/` 和 `mods/studio/templates/`。
2. 运行 `/usr/bin/python3 -I -B ~/.config/herdr-app/mods/studio/runtime/setup.py --hooks`，将 Herdr `programs.json` 与 `herdr-core/templates/` 切到 Studio 启动器，并在 Codex / MiniMax 用户配置登记 SessionStart hook（保留原有条目，遇显式禁用配置会停止）。自动计时依赖 Studio 状态栏，切换布局后请回到 Studio 唤醒。

## 保护和限制

工作中、待审批、带在线子对话、存在编辑草稿或传输的对话会跳过。若本机安装了 Ferret 且该对话正在使用自由通信，也会自动跳过。仅识别已知的空输入栏和工具进程。输入区布局变化、宽度不足、会话身份不明或发现未知子进程时会保留运行。mcode 还需完整显示唯一标题并匹配登记的 ID。后台进程检查覆盖本地进程树，独立服务、其他客户端和远端任务不一定可见。

原生远程终端和 helper 不参与；本机 CLI 使用 Ferret 镜像时仍可参与。点击月亮后终端重新出现输入提示再输入。调试时可运行 `/usr/bin/python3 -I -B ~/.config/herdr-app/mods/studio/runtime/dormancy.py scan` 查看受管终端，用 `check <地址> <created>` 进行只读检查。对外控制接口为 `runtime/ctl.py`（protocol v1）。测试入口为 `node tests/dormancy.cjs`、`python3 -B tests/test_runtime_dormancy.py` 和 `python3 -B tests/test_runtime_ctl.py`。
