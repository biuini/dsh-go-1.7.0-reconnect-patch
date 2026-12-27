# DSH Go 2.3.3 非官方修补（断连恢复 + Root 通道 + 模型厂商分组 + 启动提速 + 预装模型/技能管理 + Agent 可卸载 + 回答版本树/操作审计/存储管理）

本仓库对 **DSH Go 2.3.3** 做若干修补，并提供据此构建的 ARM64 APK。

## 装哪个

**同一次发布提供两个包**，在同一个 Release 里并排下载，按手机的授权方式选一个：

| 包 | 含补丁 | Android Shell 通道 |
| --- | --- | --- |
| `-root.apk` | `0001+0003+0004+0005+0006+0007+0008+0009+0010+0011+0012+0013+0015+0016+0017+0018+0019+0020+0021+0022` | Shizuku / 自连 ADB / KernelSU·Magisk |
| `-noroot.apk` | `0001+0004+0005+0006+0007+0008+0009+0010+0011+0012+0013+0015+0016+0017+0018+0019+0020+0021+0022` | 只有 Shizuku / 自连 ADB |

两者内容相同，只差 `0003` root 通道；动效都与上游 2.3.3 一致（120 Hz 满帧）。

两个包都预装了两个原生插件。快捷入口是输入框上方那一行最末的「插件」胶囊（点开就是各面板）；
「设置 › 插件」页、「全部功能」页、对话详情「插件」页签和输入框加号面板里也都能进：

- **模型管理**（`dsh-go-model-organizer@0.4.5`）：五大类分组、渠道筛选/启停/排序、
  一键切换、通断测试（编辑模式可勾选任意模型后「测试选中」）、批量清理、报错翻译
- **技能管理**（`local-skill-manager@0.4.4`）：技能分类、一键启用、更新检查、重复技能清理

已弃用：

| 版本 | 含补丁 | 原因 |
| --- | --- | --- |
| `v1.8.1-r1` | `0001 + 0002 + 0003` | 含 `0002`，高刷屏掉帧 |
| `v1.8.1-r2` | `0001 + 0002` | 含 `0002`，高刷屏掉帧 |
| `v1.8.1-r3` | `0001 + 0003` | 已被 `v1.8.1-r5` 取代（少了模型厂商分组） |
| `v1.8.1-r4` | `0001` | 已被 `v1.8.1-r6` 取代（少了模型厂商分组） |
| `v1.8.1-r5` | `0001 + 0003 + 0004` | 基线是上游 1.8.1，已被 `v1.8.2-r1` 取代 |
| `v1.8.1-r6` | `0001 + 0004` | 基线是上游 1.8.1，已被 `v1.8.2-r2` 取代 |

> **为什么砍掉 `0002`。** `0002` 把材质动画压到 30 fps、语音光晕压到 60 fps，是给
> **1.7.0** 打的补丁——那时上游漏了这两个组件，120 Hz 上每帧重绘。**1.8.0 起上游已经
> 自带高刷智能回落**（无交互时过滤空闲帧、桌宠帧、隐藏 WebView），再叠一层帧率上限
> 只会让界面看起来卡。2026-12-10 有用户在 OnePlus PJZ110（120 Hz）上反馈明显掉帧，
> 据此从 r3 起移除该补丁。补丁文件仍留在 `patches/` 里供复现旧版。

补丁说明：

- `0001` 断连恢复：解决「网络断开后客户端不再重连、会话永久卡死」；
- `0002` 动效 GPU 优化：**仅 r1/r2 使用，已因掉帧弃用**，见上；
- `0003` Root 通道：v2.2.0 起上游已内置 Android Shell root 后端，本补丁只把
  `RootAccessGate` 解锁（无需另装 `host-root` 插件），KernelSU / Magisk 用户不装 Shizuku、
  不开无线调试也能执行系统命令；安全模式与运行维护仍会锁定。
- `0004` 选择模型按厂商分区：目录协议只给 provider + 模型名，一个渠道下会平铺
  GLM / 盘古 / DeepSeek / Kimi 十几个模型；按名称前缀识别厂商后分区加标题，
  单一厂商的渠道不加标题。`v1.8.2-r3` 与 `v1.8.2-r4` 都包含它。
- `0005` 厂商分区可折叠：当前选中模型所在区默认展开、其余收起，一屏能看到全部
  厂商名；收起动画复用上游 `ExpandReveal`，完全收起后子树移出布局。
  依赖 `0004`。`v1.8.2-r5` 与 `v1.8.2-r6` 都包含它。
- `0006` 跨渠道搜索：选择器顶部加搜索框，匹配模型名、id 和渠道名，忽略大小写与
  空格/连字符（`glm 5.3` 命中 `glm-5.3`）；有搜索词时不看渠道筛选、结果平铺不折叠。
  依赖 `0005`。`v1.8.2-r5` 与 `v1.8.2-r6` 都包含它。
- `0008` **启动提速**：l2s store 目录存在但为空时也走快速路径。PRoot 搬完最后一个链接名会
  留下空目录 `root/.l2s`，旧判定只要目录存在就完整遍历 rootfs —— 实测 78 个链接花 18.7 秒
  （`nuclei-templates` 有 14965 个文件）。`v2.1.2-r20` 包含它。
- `0007` **启动修复**：tawcroot 的失败记录只在「切回 PRoot 的链接转换还没做完」时生效；
  转换做完后清掉它、重新尝试 tawcroot。解决 rootfs 里有大目录（实测 14965 个文件的
  `nuclei-templates`）时转换耗时 19 秒、之后永久停在 PRoot 的问题
  （PRoot 开盘 26 秒，tawcroot 只要 6–9 秒）。`v1.8.2-r9` 与 `v1.8.2-r10` 包含它。
- `0009` **思考模式胶囊**：输入框上方胶囊行里加一颗「思考深度 · 高」胶囊，
  只在当前模型有 ≥2 档思考深度时出现；点开弹出分段胶囊直接换档，
  不用进模型选择器。`v2.1.2-r20` 包含它。
- `0010` **提示词增强**：输入框旁（发送键左边）加一颗增强按钮，用当前会话选中的
  模型把草稿改写成清晰、自包含、可直接执行的提示词并回填输入框（不发送）；
  请求中显示转圈并防连点，失败/超时保留原文并可重试。`v2.1.2-r20` 包含它。
- `0011` **Agent 可卸载**：Agent 设置页版本卡片里加「卸载」按钮（带确认），移除本应用
  安装的 Claude SDK、Codex、Pi、Antigravity 组件，并同时清空该 Agent 的聊天记录、
  登录凭据和 API Key；聊天渠道与运行中会话一并解绑。运行时 rootfs 里的桥接由
  `scripts/inject-plugins.py` 同步替换为打补丁后的版本，并补入新桥接文件
  `lib/index.js`、`lib/audit.js`（保留 `lib/session-deletion.js`；
  runtimeVersion 追加 `-r39`，旧版升级会重新解包 runtime）。
- `0012` **归档会话强制删除**：归档对话操作面板新增「强制删除」，删除失败弹窗里也提供
  「强制删除」重试；主机只对已归档会话接受 `force: true`，跳过运行状态、活动目标、
  定时任务与校验，直接删除并清理缓存/查询/工作区索引与子代理会话（runtime
  `core.mjs` 与桥接 `session-deletion.js` 同步注入 rootfs）。
- `0013` **存储空间清理**：设置 › 通用新增「存储空间清理」页与设置搜索项，按分类统计并
  清理应用缓存、临时文件、图片快照、市场目录/工坊导出缓存、引擎缓存与追踪日志/诊断
  快照；对话、附件、技能、备份、设置和运行环境不动。
- `0015` **回答版本树**：同一回答的重答/编辑版本汇成版本树，可在对话里切换版本、
  并排对比两版回答的逐行差异；内容过长时截断并提示。
- `0016` **操作审计**：设置 › 通用新增「操作审计」页，桥接记录权限、工具与插件操作
  （本地按月 JSONL，仅固定元数据，不记对话正文、工具参数或凭据），支持按分类/结果/
  时间/关键词筛选并导出。
- `0017` **存储管理**：存储空间清理升级为可勾选管理页，提供存储概览（占用合计/可清理/
  其他数据/运行环境）、按修改时间筛选、附件/工作区/技能/插件/备份/审计日志分组、
  批量选择与确认；附件、工作区、技能、插件、备份等删除后不可恢复的项目仅手动勾选。
- **模型管理增强**：编辑模式勾选任意模型后可「测试选中」通断（可跨渠道）。
- 已移除 `0014`「用量与费用」面板与其桥接记录/客户端 API。

**历史版本**：`v1.7.0-r1/r2/r3` 对应上游 1.7.0；`v1.8.1-r1`–`r6` 已弃用（见上表）。
最新版本 `v2.3.3-r39`（同步上游 2.3.3，新增上下文自动压缩：阈值触发 / 手动 `/compact`、摘要保留目标与已确认结论、失败保留原文并写日志；预装模型管理/技能管理，新增内置 magpie 中转网关——设置 › 中转网关：多供应商聚合、原生管理页、一键接入对话、打开管理界面（登录授权/签到助手/路由分组），内置 bun 修复插件安装；修复覆盖升级后网关二进制缺失，新增模型手动勾选测试通断，不具有用量与费用和长期记忆，保留回答版本树、操作审计、存储管理与提示词增强修复）由
[.github/workflows/build-patched-apk.yml](.github/workflows/build-patched-apk.yml) 在 GitHub Actions
上构建。

## 来源

| 项 | 值 |
| --- | --- |
| 上游项目 | https://github.com/ccch1mneyyy/dsh-go |
| 基线版本 | `v2.3.3`（2026-12-23 发布） |
| 源码包 | `https://github.com/biuini/dsh-go-1.7.0-reconnect-patch/releases/download/upstream-source-v2.3.3/dsh-go-2.3.3-source.tar.gz`（镜像发布；上游原始 codeload 链接见 upstream.env 注释） |
| 源码包 SHA-256 | `128791aad4bd6ebbd627a4dd28b94bb60f8d99739a5480403fbc4726a6d9590c` |
| 上游许可 | GNU AGPL-3.0（见 [LICENSE](LICENSE)） |
| 上游作者 | ccch1mneyyy 及贡献者 |

本仓库不是上游官方仓库，与上游维护者无关；修改涉及断连语义、两处动效绘制节流、
Android Shell 新增的 root 后端，以及预装的两个原生插件（模型管理、技能管理）；
未改动遥测、模型调用或授权逻辑。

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

## 界面动效 GPU 优化

120 Hz 屏上开启动效后 GPU 占用高，而把刷新率降到 30 Hz 就明显变低。根因是
`RefreshRateService` 一有帧就申请最高刷新率，而最费 GPU 的 Metal 着色器与语音光晕
在 120 Hz 下每帧重绘（上游已给 VoiceRing、BorderBeam 做了节流，唯独漏了这两个）。
补丁把材质动画的重绘上限设为 30 fps、语音光晕设为 60 fps，手指交互仍逐帧绘制，
动画的时间与速度不变。

完整补丁：[patches/0002-ambient-motion-frame-cap.patch](patches/0002-ambient-motion-frame-cap.patch)
修改后文件：[changed-files/metal_shader.dart](changed-files/metal_shader.dart)、
[changed-files/voice_beam.dart](changed-files/voice_beam.dart)
原理、阈值调整与验证方法：[docs/PERFORMANCE.md](docs/PERFORMANCE.md)

## Root 通道（Android Shell）

Android Shell 原本只有 Shizuku 和自连 ADB 两个后端。`0003` 增加 `root` 后端：
连接时启动一次 `su -c app_process` 宿主，协议、超时、输出上限、取消语义全部复用；
停止、切换后端或 App 退出时宿主随之退出，**没有常驻 root 进程**。

- 打开页面只查 `su` 文件，不执行 `su`、不弹授权；点「连接所选通道」才请求 root；
- `probe()` 在执行命令前读取实际 UID，root 只接受 `uid == 0`；
- 每条命令仍需原生确认卡，root 不绕过 `PhoneAndroidShell` 的授权逻辑；
- root 不可用时返回 `rootMissing`，不影响 Shizuku / ADB。

完整补丁：[patches/0003-root-gate-unlock.patch](patches/0003-root-gate-unlock.patch)（旧的 v2.1.2 root 后端补丁已归档到 `patches/legacy/`）
设计、生命周期与构建注意：[docs/ROOT.md](docs/ROOT.md)

构建链路记录（含 ARM64 宿主上的 AOT 交叉执行）：[docs/BUILD.md](docs/BUILD.md)

## 验证

`0001`（断连恢复）在隔离包内 `dart test` 三项全部通过（原构建时已跑）：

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

`0002`（动效优化）已用 `patch --dry-run` 验证两个 hunk 能干净应用；绘制节流需要在真机上
按 [docs/PERFORMANCE.md](docs/PERFORMANCE.md) 的 GPU 占用方法验证。构建由 GitHub Actions
完成：1.7.0 基线运行 `47610765308`、1.8.1 基线运行 `48478888107` 全部步骤通过；1.8.2 见下。
运行环境包清单摘要、APK 内的 manifest / resources.arsc / libapp.so 均已校验。
1.8.1 首次构建被 Maven Central 的 429 限流卡住（`bcutil` 是动态版本区间，Gradle 会去
Central 拉 metadata 且不重试），工作流已改为钉住 BouncyCastle 1.81 并把 Central 从该组
的解析路径里排除，详见 `.github/workflows/build-patched-apk.yml` 的 Build AAB 步骤。

`0003`（root 后端）已在原始文件副本上 `patch --dry-run` 验证 12 个文件可干净应用，
应用结果与 `changed-files/` 逐字一致；Kotlin 侧的 `ShellRootBackend` 复用原有
`ShellLink` / `ShellJobCore` 协议，构建时再由 Dart/Kotlin 编译器做完整检查。

## 复现构建

```sh
# 1. 取上游源码、校验 SHA-256、解压到 ./work 并按顺序打上全部补丁
#    （0001 断连恢复 + 0002 动效优化 + 0003 root 通道；版本钉在 upstream.env）
scripts/fetch-upstream.sh

# 2. 在隔离包里验证关闭语义
scripts/verify-patch.sh work/upstream-src

# 3. 准备运行环境包（从官方 2.3.3 APK 提取，运行环境与 App 版本绑定，不能跨版本混用）
#    见 docs/BUILD.md 的「运行环境包」一节

# 4. 构建（flutter build apk --release 在 AGP 9.1.0 下会丢 manifest，走 AAB + bundletool，见 docs/BUILD.md）
cd work/upstream-src/app
flutter build appbundle --release --flavor arm64 --target-platform android-arm64 \
  --build-name 2.3.3 --build-number 12212101 \
  --dart-define=DSH_APP_VERSION=2.3.3+12212101
```

### 云端构建（推荐）

[.github/workflows/build-patched-apk.yml](.github/workflows/build-patched-apk.yml) 在 `ubuntu-24.04`
上完成全部构建：拉取并校验上游源码 → 顺序应用 `patches/*.patch` → 从官方 2.3.3 APK 提取
运行环境包并校验摘要 → Flutter 3.47.7 / JDK 17 构建 AAB → bundletool 1.18.3 转通用 APK →
校验 APK 结构 → 上传 Actions artifact 并发布到 Release `v2.3.3-r32`。
本地化文件由 `python3 tool/l10n_merge.py` 在构建前重新生成，root 新增文案才能编译。
推送 `main` 上的补丁/脚本/工作流变更会自动触发，也可在 Actions 页手动触发。
不需要自托管构建机，也不需要上游的签名密钥。

## 产物

### v1.8.2-r6（当前可用，含 `0001 + 0004 + 0005 + 0006`）· 含 root 见 r5

> 现在仓库里**最新可用**的是 `v1.8.2-r5`（含 root）与 `v1.8.2-r6`（无 root）。
> 两者签名各不相同，互相升级要卸载一次。

### v2.3.3-r32（当前推荐，一个 Release 两个包）

Release：<https://github.com/biuini/dsh-go-1.7.0-reconnect-patch/releases/tag/v2.3.3-r32>

| 项 | `-root` | `-noroot` |
| --- | --- | --- |
| 文件名 | `dsh-go-2.3.3-arm64-r32-root.apk` | `dsh-go-2.3.3-arm64-r32-noroot.apk` |
| 含补丁 | `0001+0003+0004+0005+0006+0007+0008+0009+0010+0011+0012+0013+0015+0016+0017+0018+0019+0020+0021+0022` | `0001+0004+0005+0006+0007+0008+0009+0010+0011+0012+0013+0015+0016+0017+0018+0019+0020+0021+0022` |
| Android Shell | Shizuku / 自连 ADB / KernelSU·Magisk | 只有 Shizuku / 自连 ADB |
| 签名 | `CN=DSH Go Patched`（SHA-256 `44:0E:F4:87…33:21:AE`） | 同左 |
| 大小 / SHA-256 | 见该 Release 的 'SHA256SUMS'（构建后回填） | 同左 |

本版移除长期记忆插件（dsh-go-memory），其余沿用 v2.3.3-r31：同步上游 2.3.3、模型管理
「测试选中」通断、回答版本树、操作审计、存储管理、提示词增强修复；不包含用量与费用。

### v2.3.3-r31（历史，一个 Release 两个包）

Release：<https://github.com/biuini/dsh-go-1.7.0-reconnect-patch/releases/tag/v2.3.3-r31>

| 项 | `-root` | `-noroot` |
| --- | --- | --- |
| 文件名 | `dsh-go-2.3.3-arm64-r31-root.apk` | `dsh-go-2.3.3-arm64-r31-noroot.apk` |
| 含补丁 | `0001+0003+0004+0005+0006+0007+0008+0009+0010+0011+0012+0013+0015+0016+0017+0018+0019+0020+0021+0022` | `0001+0004+0005+0006+0007+0008+0009+0010+0011+0012+0013+0015+0016+0017+0018+0019+0020+0021+0022` |
| Android Shell | Shizuku / 自连 ADB / KernelSU·Magisk | 只有 Shizuku / 自连 ADB |
| 签名 | `CN=DSH Go Patched`（SHA-256 `44:0E:F4:87…33:21:AE`） | 同左 |
| 大小 / SHA-256 | 见该 Release 的 'SHA256SUMS'（构建后回填） | 同左 |

本版同步上游 2.3.3；新增「长期记忆」原生插件（手动/自动提炼、网状记忆库、检索权重与搜索调试、
请求时自动注入、标题/正文/标签筛选、多选标签过滤、卡片就地编辑）；模型管理编辑模式新增
「测试选中」通断；移除「用量与费用」功能；保留回答版本树、操作审计、存储管理与提示词增强修复。

### v2.3.0-r30（历史，一个 Release 两个包）

Release：<https://github.com/biuini/dsh-go-1.7.0-reconnect-patch/releases/tag/v2.3.0-r30>

| 项 | `-root` | `-noroot` |
| --- | --- | --- |
| 文件名 | `dsh-go-2.3.0-arm64-r30-root.apk` | `dsh-go-2.3.0-arm64-r30-noroot.apk` |
| 含补丁 | `0001+0003+0004+0005+0006+0007+0008+0009+0010+0011+0012+0013+0014+0015+0016+0017+0018+0019+0020+0021+0022` | `0001+0004+0005+0006+0007+0008+0009+0010+0011+0012+0013+0014+0015+0016+0017+0018+0019+0020+0021+0022` |
| Android Shell | Shizuku / 自连 ADB / KernelSU·Magisk | 只有 Shizuku / 自连 ADB |
| 签名 | `CN=DSH Go Patched`（SHA-256 `44:0E:F4:87…33:21:AE`） | 同左 |
| 大小 / SHA-256 | 见该 Release 的 'SHA256SUMS'（构建后回填） | 同左 |

本版修复已打开对话的提示词增强：从 sessionModesProvider 读当前会话的 Agent 预设传给临时会话（修复 r29 的 autoDispose provider 为 null 问题）。同步上游 2.3.0，并保留用量与费用、回答版本树、操作审计、存储管理；模型管理错误详情支持一键复制；存储空间清理 › 工作区展开不再闪退。

### v2.2.0-r25（上一版，一个 Release 两个包）

Release：<https://github.com/biuini/dsh-go-1.7.0-reconnect-patch/releases/tag/v2.2.0-r25>

| 项 | `-root` | `-noroot` |
| --- | --- | --- |
| 文件名 | `dsh-go-2.2.0-arm64-r25-root.apk` | `dsh-go-2.2.0-arm64-r25-noroot.apk` |
| 含补丁 | `0001+0003+0004+0005+0006+0007+0008+0009+0010+0011+0012+0013` | `0001+0004+0005+0006+0007+0008+0009+0010+0011+0012+0013` |
| Android Shell | Shizuku / 自连 ADB / KernelSU·Magisk | 只有 Shizuku / 自连 ADB |
| 签名 | `CN=DSH Go Patched`（SHA-256 `44:0E:F4:87…33:21:AE`） | 同左 |
| 大小 / SHA-256 | 见该 Release 的 'SHA256SUMS'（构建后回填） | 同左 |

两个 APK 挂在同一个 Release 下。

装上 `r9` 及之后的任意版本后，后续版本都能直接覆盖升级，不必卸载。

### v1.8.1-r1（已弃用，含 `0001 + 0002 + 0003`）

Release：<https://github.com/biuini/dsh-go-1.7.0-reconnect-patch/releases/tag/v1.8.1-r1>

| 项 | 值 |
| --- | --- |
| 文件名 | `dsh-go-1.8.1-arm64-root.apk` |
| 包名 | `io.github.ccch1mneyyy.dsh_app` |
| versionName / versionCode | `1.8.1` / 由 `tooling/build_number.py` 生成的分钟数 |
| 架构 | `arm64-v8a`（minSdk 26，targetSdk 28） |
| 签名 | Android debug key（`CN=Android Debug`），非上游正式签名 |
| 大小 | 239,411,551 字节 |
| SHA-256 | `96296b00754ccc828e55f922703befd91563ddb17bd612373616b73d15e96be6` |
| 状态 | **已弃用** — 含 `0002`，高刷屏掉帧，请改用 `v1.8.2-r1` |
| APK 结构 | 含 `AndroidManifest.xml`、`resources.arsc`、`libapp.so`；与 `-noroot` 条目数相同（两者仅差 root 后端代码） |
| 打包方式 | release AAB + bundletool 1.18.3 `build-apks --mode=universal` |
| 更新日志 | 见 Release 说明；仓库内见 [CHANGELOG.md](CHANGELOG.md) |

### v1.8.1-r2（已弃用，含 `0001 + 0002`，由 `v1.8.1-r6` 取代）

Release：<https://github.com/biuini/dsh-go-1.7.0-reconnect-patch/releases/tag/v1.8.1-r2>

| 项 | 值 |
| --- | --- |
| 文件名 | `dsh-go-1.8.1-arm64-noroot.apk` |
| 包名 | `io.github.ccch1mneyyy.dsh_app` |
| versionName | `1.8.1` |
| 架构 | `arm64-v8a`（minSdk 26，targetSdk 28） |
| 签名 | Android debug key（`CN=Android Debug`），非上游正式签名 |
| 含补丁 | `0001` 断连恢复 + `0002` 动效节流；**不含** `0003` root 后端 |
| 适用 | 只用 Shizuku / 自连 ADB 的手机；Android Shell 只有这两条通道 |
| 大小 | 239,411,551 字节 |
| SHA-256 | `fd7ecf0c78ec39b284a5a17d0717bc19218494213466ae6584e7800ac9b07c6a` |
| 状态 | **已弃用** — 含 `0002`，高刷屏掉帧；无 root 需求请改用 `v1.8.2-r2` |

### v1.8.1-r3–r6、v1.8.2-r1–r6、v1.8.2-r9–r13、v1.9.2-r14、v2.0.0-r15、v2.1.0-r16、v2.1.1-r17、v2.1.1-r18、v2.1.1-r19（已弃用）

- `v1.8.1-r3`–`r6`：基线是上游 1.8.1。
- `v1.8.2-r1`–`r6`：基线是上游 1.8.2，但**签名各不相同**（那时还没有固定密钥），
  从它们升级到现在要卸载一次。
- `v1.8.2-r9`–`r10`：固定签名的第一版，但启动仍要 24.8 秒（0008 未含）。

两者都已被 `v1.8.2-r9` / `v1.8.2-r10` 取代。仍可从各自 Release 取回。

### v1.7.0-r3（含 `0001 + 0002 + 0003`，上游 1.7.0）

Release：<https://github.com/biuini/dsh-go-1.7.0-reconnect-patch/releases/tag/v1.7.0-r3>

| 项 | 值 |
| --- | --- |
| 文件名 | `dsh-go-1.7.0-arm64-root.apk` |
| 包名 | `io.github.ccch1mneyyy.dsh_app` |
| versionName / versionCode | `1.7.0` / `12061351` |
| 架构 | `arm64-v8a`（minSdk 26，targetSdk 28） |
| 签名 | Android debug key（`CN=Android Debug`），非上游正式签名 |
| 大小 | 238,037,282 字节 |
| SHA-256 | `4c35177076e97e6d5e52b401fb2ffa61ba7cd7af10624414f65e4b3783d47193` |
| APK 结构 | 758 个条目，含 `AndroidManifest.xml`、`resources.arsc`、`libapp.so`（52,233,096 字节） |
| 打包方式 | release AAB + bundletool 1.18.3 `build-apks --mode=universal` |
| 更新日志 | 见 Release 说明；仓库内见 [CHANGELOG.md](CHANGELOG.md) |

### v1.7.0-r2（含 `0001 + 0002`）

Release：<https://github.com/biuini/dsh-go-1.7.0-reconnect-patch/releases/tag/v1.7.0-r2>

| 项 | 值 |
| --- | --- |
| 文件名 | `dsh-go-1.7.0-arm64-perf.apk` |
| 包名 | `io.github.ccch1mneyyy.dsh_app` |
| versionName / versionCode | `1.7.0` / `12061300` |
| 架构 | `arm64-v8a`（minSdk 26，targetSdk 28） |
| 签名 | Android debug key（`CN=Android Debug`），非上游正式签名 |
| 大小 | 238,033,186 字节 |
| SHA-256 | `cb5c2a7b371cbad594de4e23a5fee41aee29ae6c773ceefc350a4957565b607a` |
| APK 结构 | 758 个条目，含 `AndroidManifest.xml`、`resources.arsc`、`libapp.so`（52,233,096 字节） |
| 打包方式 | release AAB + bundletool 1.18.3 `build-apks --mode=universal` |
| 更新日志 | 见 Release 说明；仓库内见 [CHANGELOG.md](CHANGELOG.md) |

### v1.7.0-r1（旧包，仅 `0001`）

| 项 | 值 |
| --- | --- |
| 文件名 | `dsh-go-1.7.0-arm64-patched.apk` |
| versionName / versionCode | `1.7.0` / `12060817` |
| 大小 / SHA-256 | 233,404,607 字节 / `23519fa2d22080cf8c531481e0953bdf90f3f9de68a54d41aed7cd93534c4fc5` |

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

## 启动速度：先量插件体积，再怀疑补丁

引擎慢的时候，先分清是 **App 的启动链路** 还是 **node_modules 的体积**。本机上实测的
完整链条（同一台一加 PJZ110，Android 17，`tawcroot` 模式，`startup: ... dsh ??? ms`）：

| 阶段 | `dsh` 耗时 | 当时的改动 |
| --- | --- | --- |
| 最初 | 26,050 ms | 每次启动被永久跳过 tawcroot（补丁 `0007` 修） |
| `v1.8.2-r9` / `r10` | 24,775 ms | tawcroot 回来了，但空 `.l2s` 目录触发全盘遍历（补丁 `0008` 修） |
| `v1.8.2-r11` / `r12` | 10,290 ms | 手工删掉空的 `/root/.l2s` |
| 插件装到 39 个 | 17,825 / 18,687 / 21,056 / 30,518 ms | —— |
| **删掉 `@openai` 后** | **4,092 ms** | 见下 |

### 元凶：`@openai/codex-linux-arm64`

`@deepseek-ai/dsh-subagent-codex` 插件带一个 278.4 MB 的 Codex CLI 二进制
（`@openai/codex-linux-arm64`），而整个 `node_modules` 才 368 MB —— 它一个人占了 76%，
比引擎本体（89 MB）还重三倍。它在 `dsh.profile.bundles` 里，每次启动都会加载，
冷启动要把它从闪存读一遍。

热态几乎免费，冷态就是 20 秒以上。**这是最容易误判的地方**：在已运行的容器里
`dsh web` 只要 3.6 秒（page cache 全热），于是容易得出「插件不是主因」的错误结论。

### 排查

```sh
# 谁最占地方
du -sh ~/.dsh/profiles/web/node_modules/*/ | sort -rh | head -10

# 某个大包是谁的依赖（scoped 包占两层目录，用 -r）
grep -rl '"@openai/' ~/.dsh/profiles/web/node_modules --include=package.json \
  | grep -v '/@openai/'
```

### 卸载

```sh
cd ~/.dsh/profiles/web
cp package.json /tmp/package.json.bak          # 先备份

# 从 dependencies 和 dsh.profile.bundles 各删一处
python3 - <<'EOF'
import json
p = 'package.json'
d = json.load(open(p))
d['dependencies'].pop('@deepseek-ai/dsh-subagent-codex', None)
b = d['dsh']['profile']['bundles']
if '@deepseek-ai/dsh-subagent-codex' in b: b.remove('@deepseek-ai/dsh-subagent-codex')
json.dump(d, open(p, 'w'), ensure_ascii=False, indent=2)
EOF

# 删目录（rm -rf 可能被安全插件拦，用 python）
python3 -c "
import shutil
for t in ['node_modules/@openai', 'node_modules/@deepseek-ai/dsh-subagent-codex']:
    shutil.rmtree(t, ignore_errors=True)
"
```

代价是 `subagent_codex` 工具没了（用 Codex 当子代理的那个）；其他功能不受影响。
**别重装这个插件**，它会把 278 MB 一起带回来。

### 排除了的嫌疑

| 嫌疑 | 实测 |
| --- | --- |
| 技能扫描 | 185 个 `SKILL.md` 全读一遍 0.47 秒，不是瓶颈 |
| `--patch` 覆盖文件 | 带全部 5 个 `--patch` 与裸跑同速（3.8 s vs 3.6 s） |
| CPU 调度被限 | `DshService` 已在 spawn **之前** `startForeground` + `PARTIAL_WAKE_LOCK`；普通 App 也设不了负 nice（`setpriority` 会 EPERM） |
| Node 编译缓存（`NODE_COMPILE_CACHE`） | 热态实测无收益甚至更慢；冷态未验证，**不要**当成优化项 |

## 安装

**签名固定了**。从 `v1.8.2-r9` 起，本仓库所有构建共用一个长期签名密钥
（`CN=DSH Go Patched`，SHA-256 `44:0E:F4:87…33:21:AE`，有效期至 2126 年），
所以**同一仓库的新版本可以直接覆盖安装**，不用再卸载。

例外：`v1.8.2-r6` 及更早的版本各自用了不同的临时签名，从那些版本升级到 r9 及之后仍需卸载一次；
之后再升级就不用。上游正式包的签名与这里不同，互装也要先卸载。

卸载会清除本地会话数据；内置运行环境会在首次启动时从 APK 内解压，无需另装。

## 上游更新时怎么同步

版本钉在 [upstream.env](upstream.env)（tag、tarball URL、tarball SHA-256），所有脚本都读它。

```sh
sh scripts/check-upstream.sh
```

这个脚本查上游最新 release，下载对应 tarball，逐个试打 `patches/*.patch`，并检查上游
是否已经自己改过 `retryable` 那一行。按最后一行 `RESULT=` 分三种情况：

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
修改基于上游 `v2.3.3`，全部改动都在这几个补丁里，配合上游源码包即为完整的对应源码。
