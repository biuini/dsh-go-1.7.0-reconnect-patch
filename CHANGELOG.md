# 更新日志

本仓库只记录相对上游 `v1.7.0` 的修补构建；上游本身的更新日志见
[上游 Release](https://github.com/ccch1mneyyy/dsh-Go/releases/tag/v1.7.0)。

## v1.7.0-r3 — 断连恢复 + 动效 GPU 优化 + Root 通道

- **Android Shell 新增 root 后端（0003）**：支持 KernelSU / Magisk 的 `su`，不用装
  Shizuku、不用开无线调试。连接时启动一次 `su -c app_process` 宿主，停止/切换后端即退出；
  不常驻、不轮询、不订阅全局事件。
- **安全边界不变**：每条命令仍需原生确认卡；`probe()` 执行前读取实际 UID，root 只接受
  `uid == 0`；命令仍受 30s/60s 超时与 64 KiB 输出上限约束。
- **l10n**：新增 root 相关文案，构建时由 `app/tool/l10n_merge.py` 重新生成。
- 其余内容与 r2 相同（`0001` 断连恢复、`0002` 动效节流）。
- **产物**：`dsh-go-1.7.0-arm64-root.apk`，versionCode `12061351`，238,037,282 字节，
  SHA-256 `4c35177076e97e6d5e52b401fb2ffa61ba7cd7af10624414f65e4b3783d47193`。
- **安装**：签名为新生成的 Android debug key，与 r1/r2/上游正式包都不同，安装前需卸载旧版。

## v1.7.0-r2 — 断连恢复 + 动效 GPU 优化

- **断连恢复（0001）**：移动网络切换、锁屏、代理抖动后，传输层关闭码（`1002`、`1003`、
  `1008`、`1015`、空关闭码等）现在回到重连路径，不再卡在「连接已断开」。
- **动效 GPU 优化（0002）**：Metal 材质动画重绘上限 30 fps、VoiceBeam 光晕上限 60 fps；
  手指按下与回弹（`busy`）仍逐帧绘制，动画时长、速度与落点不变。解决 120 Hz 屏上
  开启动效后 GPU 占用过高的问题。
- **构建**：Flutter 3.47.7 / JDK 17，运行环境包取自官方 1.7.0 APK 并校验摘要；
  AAB 经 bundletool 1.18.3 转通用 APK。工作流与校验记录见
  `.github/workflows/build-patched-apk.yml`。
- **安装**：签名为新生成的 Android debug key，与 r1 / 上游正式包均不同，安装前需卸载旧版。

APK、SHA-256 与 `update.json` 见 Release `v1.7.0-r2`。

## v1.7.0-r1 — 断连恢复（旧包）

- 仅包含 `0001` 断连恢复修补。
- APK：`dsh-go-1.7.0-arm64-patched.apk`，versionCode `12060817`。
- 已由 r2 取代；保留作对照与回滚。
