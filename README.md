# DSH Go 1.7.0 断连恢复修补（非官方构建）

本仓库记录对 **DSH Go 1.7.0** 的一处传输层修补，并发布据此构建的 ARM64 APK。
修补解决的是「网络断开后客户端不再重连、会话永久卡死」的问题。

## 来源

| 项 | 值 |
| --- | --- |
| 上游项目 | https://github.com/ccch1mneyyy/dsh-go |
| 基线版本 | `v1.7.0`（2026-12-05 发布） |
| 源码包 | `https://codeload.github.com/ccch1mneyyy/dsh-go/tar.gz/refs/tags/v1.7.0` |
| 源码包 SHA-256 | `780e4f94f6e7255a064dd3b6ef4d3b20cc61c0300dd56e7d857e4dd30463785f` |
| 上游许可 | GNU AGPL-3.0（见 [LICENSE](LICENSE)） |
| 上游作者 | ccch1mneyyy 及贡献者 |

本仓库不是上游官方仓库，与上游维护者无关；所有修改仅为上述一处传输层语义修补，
未改动界面、遥测、模型调用或授权逻辑。

## 问题

移动网络切换、锁屏、代理抖动之后，客户端连接被传输层关闭（关闭码 `1002`/`1003`/`1008`/`1015`
或空关闭码），但界面停在「连接已断开」，不再自动重连，必须手动重进会话。

## 根因

`packages/dsh_remote/lib/src/protocol/close_semantics.dart` 的 `classifyControlClose()`
把「是否可重试」判成了一个固定白名单：

```dart
retryable: shutdown || heartbeat || const [1000, 1001, 1006, 1011, 1012, 1013].contains(code ?? 1006),
```

白名单之外的关闭码一律 `retryable: false`，`_controlLost()` 收到不可重试即 `_fail(reason)`，
载体进入终止状态。而 WebSocket 协议里 `1002`（协议错）、`1003`（不接受的数据）、
`1008`（策略违规）、`1015`（TLS 握手失败）以及 dart:io 在 socket 被挂起时给出的空关闭码，
都是传输层结果，不携带应用层的终止语义 —— 它们必须回到重连路径。

## 修补

传输层关闭码区间 `[1000, 4000)` 与空关闭码视为可重试；应用层码 `40xx` 仍按终态处理，
只有明确标注 `server shutdown` 或 heartbeat 的码例外：

```dart
final transportClose = code == null || (code >= 1000 && code < 4000);
retryable: shutdown || heartbeat || transportClose,
```

完整补丁：[patches/0001-reconnect-on-transport-close-codes.patch](patches/0001-reconnect-on-transport-close-codes.patch)
修改后文件：[changed-files/close_semantics.dart](changed-files/close_semantics.dart)、
[changed-files/control_close_test.dart](changed-files/control_close_test.dart)
根因分析与验证记录：[docs/PATCH.md](docs/PATCH.md)
构建链路记录（含 ARM64 宿主上的 AOT 交叉执行）：[docs/BUILD.md](docs/BUILD.md)

## 验证

隔离包内 `dart test` 三项全部通过：

```
00:00 +0: shutdown and heartbeat are classified by code and reason together
00:00 +1: replacement, auth and application close codes do not retain tunnels
00:00 +2: bare WebSocket close codes re-enter the reconnect path
00:00 +3: All tests passed!
```

负向对照：把 `retryable` 改回原白名单后，
`bare WebSocket close codes re-enter the reconnect path` 立即失败，说明该测试确实覆盖本次修补。

覆盖的关闭码：`1000 1001 1002 1003 1006 1008 1011 1012 1013 1015` 与 `null` 可重试；
`4001 4002 4003 4004 4008 4011 4012 4999` 不可重试（其中 `4003` 仍标记为 replaced）。

## 复现构建

```sh
# 1. 取上游源码、校验 SHA-256、解压到 ./work 并打补丁（版本钉在 upstream.env）
scripts/fetch-upstream.sh

# 2. 在隔离包里验证关闭语义
scripts/verify-patch.sh work/upstream-src

# 3. 准备运行环境包（从官方 1.7.0 APK 提取，运行环境与 App 版本绑定，不能跨版本混用）
#    见 docs/BUILD.md 的「运行环境包」一节

# 4. 构建（flutter build apk --release 在 AGP 9.1.0 下会丢 manifest，走 AAB + bundletool，见 docs/BUILD.md）
cd work/upstream-src/app
flutter build appbundle --release --flavor arm64 --target-platform android-arm64 \
  --build-name 1.7.0 --build-number 12060817 \
  --dart-define=DSH_APP_VERSION=1.7.0+12060817
```

## 产物

| 项 | 值 |
| --- | --- |
| 文件名 | `dsh-go-1.7.0-arm64-patched.apk` |
| 包名 | `io.github.ccch1mneyyy.dsh_app` |
| versionName / versionCode | `1.7.0` / `12060817` |
| 架构 | `arm64-v8a`（minSdk 26，targetSdk 28） |
| 签名 | Android debug key（`CN=Android Debug`），非上游正式签名 |
| 大小 | 233,404,607 字节 |
| SHA-256 | `23519fa2d22080cf8c531481e0953bdf90f3f9de68a54d41aed7cd93534c4fc5` |
| 打包方式 | release AAB + bundletool 1.18.3 `build-apks --mode=universal` |

同一 Release 还附了一个 debug 包，用于对比与抓日志：

| 项 | 值 |
| --- | --- |
| 文件名 | `dsh-go-1.7.0-arm64-debug.apk` |
| versionName / versionCode | `1.7.0` / `12060801` |
| 构建方式 | `flutter build apk --debug --flavor arm64`，同样带 1.7.0 运行环境包 |
| 与 release 的区别 | Dart 走 JIT（`kernel_blob.bin`，无 `libapp.so`）、保留断言与调试检查、带 `libVkLayer_khronos_validation.so`、未做 R8/tree-shaking |
| 大小 / SHA-256 | 326,391,210 字节 / `80c311589367f309633837cfec593411fc2649aace1f7589d49a68c49c3c96a7` |
| 用途 | 排查启动/运行期问题（JIT 下堆栈带完整符号）；**帧率与耗时不能代表正式表现** |

APK 作为 Release 附件发布，不进入 git 历史（超过 GitHub 单文件 100 MB 限制）。

## 安装

签名与上游正式包不同，**必须先卸载已安装的 DSH Go**，否则会报签名冲突。
卸载会清除本地会话数据；内置运行环境会在首次启动时从 APK 内解压，无需另装。

## 上游更新时怎么同步

版本钉在 [upstream.env](upstream.env)（tag、tarball URL、tarball SHA-256），所有脚本都读它。

```sh
sh scripts/check-upstream.sh
```

这个脚本查上游最新 release，下载对应 tarball，试打补丁，并检查上游是否已经自己改过
`retryable` 那一行。按最后一行 `RESULT=` 分三种情况：

| RESULT | 含意 | 下一步 |
| --- | --- | --- |
| `none` | 上游无新版本，补丁仍能干净应用 | 无需动作 |
| `new` | 上游有新版本，补丁仍能干净应用 | 按脚本末尾打印的内容更新 `upstream.env` 的 tag / URL / SHA-256，然后跑 `scripts/verify-patch.sh work/upstream-src`，再按 [docs/BUILD.md](docs/BUILD.md) 用新版本重新出包，最后更新 README 的产物表与 `SHA256SUMS` |
| `conflict` | 补丁打不上，或上游已自行修了这个问题 | 看 `work/conflict/` 里的上游原文件，按 [docs/PATCH.md](docs/PATCH.md) 的语义重做 hunk；若上游采用同类修法，则本仓库只需补发布一个新的 release |

`scripts/check-upstream.sh` 的退出码：`0` = 无更新 / 补丁可应用，`2` = 有更新，`3` = 冲突。

自动化：[.github/workflows/upstream-watch.yml](.github/workflows/upstream-watch.yml) 每周一 03:00 UTC 跑一次
`scripts/check-upstream.sh`，结果不是 `none` 时自动开 issue（已存在同名 issue 时改为追加评论）；
也可在 Actions 页手动触发 `workflow_dispatch`。手动等效命令：

```sh
sh scripts/check-upstream.sh
```

## 许可

本仓库的修改部分同样以 GNU AGPL-3.0 发布，与上游一致。

构建链路中的三处非标准绕行（aarch64 宿主上运行 x86_64 `gen_snapshot`、从官方 APK 提取运行环境包、
AGP 9.1.0 的 APK 打包缺 manifest 而改走 AAB + bundletool）记录在 [docs/BUILD.md](docs/BUILD.md)。
修改基于上游 `v1.7.0`，全部改动都在这一个补丁里，配合上游源码包即为完整的对应源码。
