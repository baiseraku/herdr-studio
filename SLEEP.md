# 对话休眠

在 Studio 左下角点「休眠」切换自动休眠。窄窗口只显示月亮图标。开启时按钮有底色。这个开关独立于底栏控制电脑睡眠的「防休眠」。

- 默认开启。受 Ferret 管理的本机 Codex、Antigravity（agy）和 MiniMax Code（mcode）主对话在后台连续空闲 15 分钟后才会尝试休眠。切回前台、开始新任务、取消固定或重载布局后重新计时。当前标签的所有分屏均保留。
- 将鼠标移到侧栏的对话上，点行末月亮。点「固定」可一直保留该对话，点图钉可以取消固定。要立即休眠，请先切到其他标签，再从原对话的月亮菜单点「休眠」。
- 已休眠的对话显示月亮。选择标签会唤醒它，也可单击月亮在后台唤醒。恢复失败时核对原工作目录、历史文件及 Ferret 安装，再点月亮重试。关闭标签会结束启动器。
- 休眠保留标签、终端、工作目录和已保存的历史。需要重新启动 CLI 和 MCP，工具内部的内存状态会丢失。需要保留 REPL 变量等临时状态时，请固定对话。合盖、退出应用和重启 Core 属于单独的系统行为。

## 安装

1. 安装含 `codex_switch/dormancy.py` 的 Ferret，确保 Herdr 本机程序菜单使用 Ferret 的 `agent_launcher.py`。原有受管 Codex 可以继续用。旧版 agy、mcode 需下次经新版入口打开才支持休眠。
2. 使用 mcode 时运行 `/usr/bin/python3 -I -B /Applications/Ferret.app/Contents/Resources/codex_switch/mcode_session.py --install`。它在 MiniMax 用户配置加入 SessionStart 登记，保留其余条目，遇到显式禁用的配置会停止。卸载时只移除这条命令。新对话完成首次交互后才能核对身份。
3. 在 Studio 仓库运行 `python3 -B install.py`。自动计时依赖 Studio 状态栏，切换布局后请回到 Studio 唤醒。

## 保护和限制

工作中、待审批、带在线子对话、已建立 Ferret 自由通信、存在编辑草稿或传输的对话会跳过。仅识别已知的空输入栏和工具进程。输入区布局变化、宽度不足、会话身份不明或发现未知子进程时会保留运行。mcode 还需完整显示唯一标题并匹配登记的 ID。后台进程检查覆盖本地进程树，独立服务、其他客户端和远端任务不一定可见。

原生远程终端和 helper 不参与；本机 CLI 使用 Ferret 镜像时仍可参与。点击月亮后终端重新出现输入提示再输入。调试时可运行 `/usr/bin/python3 -I -B /Applications/Ferret.app/Contents/Resources/codex_switch/dormancy.py scan` 查看受管终端，用 `check <地址> <created>` 进行只读检查。测试入口为 `node tests/dormancy.cjs`。
