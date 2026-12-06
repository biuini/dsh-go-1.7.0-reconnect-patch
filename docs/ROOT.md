# Android Shell 的 root 后端（0003）

## 目标

让 KernelSU / Magisk 用户不用装 Shizuku、也不用开无线调试，就能使用现有的
Android Shell 通道执行本机系统命令。**不引入常驻 root 进程、不轮询、不订阅全局事件。**

## 结构

```
Flutter: AndroidShellBackend.root
  └─ AndroidShellChannel.configure/connect
       └─ AndroidShellController
            ├─ ShellShizukuBackend   (原有)
            ├─ ShellAdbBackend       (原有)
            └─ ShellRootBackend      (新增)

ShellRootBackend.connect():
  su -c 'CLASSPATH=<app apk> exec /system/bin/app_process /system/bin
         io.github.ccch1mneyyy.dsh_app.phone.shell.AndroidShellMain'
```

- `AndroidShellMain` 是原有的控制宿主：先写 `DSH_ANDROID_SHELL_V1` 魔数，再按帧
  收发 `Bundle`。root 进程只是把宿主换成了 uid 0，协议、`ShellJobCore`、超时、
  输出上限、取消语义全部复用。
- 每条用户命令仍由 `ShellHost` 起一个独立的 `AndroidShellJobMain` 子进程；
  子进程用 `setsid` 自成进程组，超时/取消按进程组 `SIGKILL`，不会影响 App
  或 shell 宿主。
- `ShellProtocol.validUid("root", uid)` 只接受 `uid == 0`；`probe()` 在真正执行
  命令前先读实际 UID，状态页显示的 UID 不是猜的。
- 每次命令仍要经过 `PhoneAndroidShell.run` 的原生确认卡；root 只是多了一个
  可选后端，不绕过确认、不扩大屏幕操控的免确认范围。

## 生命周期

| 阶段 | 行为 |
| --- | --- |
| 打开/刷新 Android Shell 页 | 只做 `su` 文件查找，不执行 `su`，不弹授权 |
| 选择 Root 并点「连接所选通道」 | 启动一次 `su -c app_process`，KernelSU / Magisk 此时弹授权 |
| 执行命令 | 复用已连接的宿主；单条命令仍起独立子进程 |
| 停止 / 切换后端 / App 退出 | 关闭宿主 stdin，宿主退出；必要时 `destroyForcibly` |
| root 不可用 | 返回 `rootMissing`，不影响 Shizuku / ADB 后端 |

## 稳定性边界

- 宿主只在连接期间存在，不注册开机广播、不建前台服务、不写常驻脚本。
- `su` 找不到时直接失败，不尝试提权技巧、不改 SELinux、不写 `/system`。
- 宿主 stderr 单独抽干，避免 `su` 输出把控制管道堵死。
- 连接失败统一回 `rootDenied` / `rootMissing` / `connectFailed`，不自动重试
  已派发的命令。

## 构建注意

新增的 l10n 键在 `app/lib/l10n/parts/android_shell_{zh,en}.arb`；生成文件
`app/lib/l10n/gen/` 由 `app/tool/l10n_merge.py` 重新生成。云端工作流在
`flutter pub get` 之后执行：

```sh
python3 tool/l10n_merge.py
```

本地构建同理；否则 `l10n.androidShellRoot*` 这些 getter 不存在。
