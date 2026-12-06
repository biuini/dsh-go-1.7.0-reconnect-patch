# 更新日志

本仓库只记录相对上游 `v1.7.0` 的修补构建；上游本身的更新日志见
[上游 Release](https://github.com/ccch1mneyyy/dsh-Go/releases/tag/v1.7.0)。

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
