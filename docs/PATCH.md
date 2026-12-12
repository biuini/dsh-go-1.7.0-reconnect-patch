# 断连恢复修补：根因、改动与验证

## 1. 现象

DSH Go 1.6.1 / 1.7.0 / 1.8.0 / 1.8.1 在以下场景后不再自动重连，界面停在断开状态：

- 锁屏数分钟后点亮；
- Wi-Fi 与移动数据互切；
- 开关飞行模式；
- 代理/中转节点抖动导致连接被中途掐断。

此时手动退出会话再进入即可恢复，说明服务端与凭据都没问题，是客户端把连接状态判成了终态。

## 2. 调用链

```
WebSocket onDone / onError
  └─ ControlChannel._onClose(code, reason)
       └─ classifyControlClose(code, reason)      // packages/dsh_remote/lib/src/protocol/close_semantics.dart
            └─ ControlCloseClassification.retryable
                 └─ _controlLost()
                      ├─ retryable == true  → 进入重连（backoff）
                      └─ retryable == false → _fail(reason)，载体终止，不再重连
```

## 3. 根因

`classifyControlClose()` 用一个固定白名单判定「可重试」：

```dart
retryable: shutdown || heartbeat || const [1000, 1001, 1006, 1011, 1012, 1013].contains(code ?? 1006),
```

名单之外一律 `retryable: false`。而 WebSocket 关闭码语义里，`1002`（协议错）、`1003`（不接受的数据）、
`1008`（策略违规）、`1015`（TLS 握手失败）都是**传输层结果**，不携带应用层的终止意愿；
dart:io 在 socket 被系统挂起时还会给出空关闭码（`code == null`）。

白名单把这几种情况判成终态，`_controlLost()` 于是 `_fail(reason)`，载体进入 terminated，
后续任何重连尝试都被拒绝 —— 症状就是「断开即卡死」。

`1002` 只是移动网络下最容易命中的一个，单独特判 `1002` 只能掩盖其中一类。

## 4. 改动

把「传输层关闭」和「应用层终止」分开判：

```dart
final transportClose = code == null || (code >= 1000 && code < 4000);
bretryable: shutdown || heartbeat || transportClose,
```

- 传输层关闭码区间 `[1000, 4000)` 与空关闭码 → 可重试；
- 应用层码 `40xx`（`AUTH_INVALID`、`CONNECTION_REPLACED`、`HOST_BUSY` 等）→ 仍为终态，行为不变；
- 例外保留：明确 `server shutdown` 或 heartbeat 的码仍然可重试，与改动前一致。

`replaced: code == 4003` 未改动。

## 5. 测试

`packages/dsh_remote/test/control_close_test.dart` 在原有用例基础上新增：

```dart
test('bare WebSocket close codes re-enter the reconnect path', () {
  for (final code in [1000, 1001, 1002, 1003, 1006, 1008, 1011, 1012, 1013, 1015]) {
    expect(classifyControlClose(code, '').retryable, isTrue);
  }
  expect(classifyControlClose(null, '').retryable, isTrue);
});
```

原用例的断言集合从 `[1000, 1001, 1006, 1011, 1012, 1013]` 挪进新用例，
`40xx` 的终态断言保持不变，因此「应用层码不被误判为可重试」这一点仍被覆盖。

隔离包内执行结果：

```
00:00 +0: shutdown and heartbeat are classified by code and reason together
00:00 +1: replacement, auth and application close codes do not retain tunnels
00:00 +2: bare WebSocket close codes re-enter the reconnect path
00:00 +3: All tests passed!
```

## 6. 负向对照

把 `retryable` 改回原白名单，其余不变，重跑同一测试：

```
00:00 +0: shutdown and heartbeat ...
00:00 +1: replacement, auth and application close codes ...
00:00 +2: bare WebSocket close codes re-enter the reconnect path  [FAILED]
```

失败即证明该用例真的在约束本次改动，而不是恒真断言。

## 7. `0002` 为什么在 1.8.x 上弃用

`0002` 的 30/60 fps 上限是为 **1.7.0** 准备的：那一版上游没有节流 Metal 材质与 VoiceBeam。
**1.8.0 起上游自带高刷智能回落**（空闲帧过滤、桌宠帧过滤、隐藏 WebView 暂停、滤镜路径复用），
在 120 Hz 设备上再叠一层硬上限只会把可用的 120 fps 锁成 30 fps，用户看到的就是掉帧。
2026-12-10 收到 OnePlus PJZ110 实测反馈后，从 `v1.8.1-r3` 起不再应用本补丁。
补丁文件保留在 `patches/`，仅用于复现 r1/r2。

## 8. 在 1.8.1 上的复核

- 上游 1.8.1 的 `close_semantics.dart` 与 1.7.0 **逐字节相同**，`relay_transport.dart`
  也一行未改（两者均 971 行），`_controlLost()` 里 `if (!reason.retryable || _lease?.canDetach != true
  || !_dataPlaneAlive) { _fail(reason); return; }` 与 1.7.0 完全一致 —— 补丁仍然命中同一个根因。
- 补丁以 `--fuzz=0` 在 1.8.1 源码上干净应用，落地结果与 `changed-files/close_semantics.dart`
  逐字节一致；`scripts/verify-patch.sh` 在 ARM64 + Dart 3.14.3 下三条用例全部通过，
  负向对照（退回旧白名单）第 3 条立即失败。

## 9. 0004：选择模型按厂商分区

**症状**：一个渠道下模型平铺。「码道 CodeArts」同时有 GLM-5.2 / GLM-5.3 / openpangu-2.1-pro /
kimi-k3 / kimi-k3.1-pro / deepseek-v4.1-flash-1017 等，找某个厂商要逐行扫。

**约束**：`session/modelCatalog` 的 `ProviderGroup` 只有 `id` / `name` / `models`，
`ModelInfo` 只有 `provider` / `id` / `name` / `description` / `efforts`——**没有厂商字段**。
所以只能在客户端从模型名推断，无法从协议拿。

**改动**（只碰 `app/lib/ui/chat/model_sheet.dart`）：

- `enum ModelVendor` + `vendorOf()`：按前缀表匹配，长前缀优先。
- `groupByVendor()`：分区并排序，`other` 垫底。
- `_VendorSections`：`sections.length < 2` 时直接退回原 `_ModelGrid`，不加标题。
- `_picker()` 里把 `_ModelGrid` 换成 `_VendorSections`。

**归一化**（匹配前依次剥掉）：`vendor/model` 路径段 → `sn-` 转售前缀 → `:free` 价格后缀。

**为什么不用「渠道 = 厂商」**：渠道是转售/聚合商（代码、星驰、寻梦），同一渠道代理多家
厂商的模型；r5 之前的渠道胶囊已经按渠道分了，0004 是在渠道**内部**再按厂商细分。

**验证**：用真实清单（5 渠道 / 91 模型）全量跑过：
`aill` 69 个 → DeepSeek 12 / GPT 11 / MiniMax 10 / GLM 8 / Kimi 5 / 混元 5 / MiMo 3 /
Qwen 3 / SenseNova 2 / Spark 1 / Step 1 / 其它 8；
`码道 CodeArts` 9 个 → GLM 4 / Kimi 2 / DeepSeek 1 / 盘古 1 / 其它 1；
`星驰` 1 个 → GPT 1（单厂商，不显示标题）；`寻梦` 11 个 → GLM 4 / DeepSeek 4 /
MiniMax 2 / MiniCPM 1；`deep` 1 个 → DeepSeek 1（单厂商）。
归「其它」的 9 个确实无厂商标识可依：`auto`、`group/smart-coding`、`group/reasoning`、
`speed`、`space-bunny`、`raccoon-090dd3/19b265/405a1c`。
`dart format` 语法通过；补丁 `--fuzz=0` 干净应用，与手改结果逐字节一致。
**未验证**：`flutter analyze` / `flutter test` 需 Flutter SDK，本机没装（网络 ~35KB/s），
所以 UI 层只做了语法与逻辑验证，没有 widget 测试结论。

## 10. 0005：厂商分区可折叠

`0004` 只解决了「按厂商分开」，没解决「列表太长」。实测 `aill` 69 个模型 / 12 个厂商，
两列铺开约 35 行 ≈ 五屏；打开选择器时也看不出当前用的是哪个模型。

**改动**（`model_sheet.dart`，依赖 `0004`）：

- `_VendorSections` → StatefulWidget，持 `Set<ModelVendor> _open`。
- 初始集合 = 选中模型所在区（找不到就第一段）——保证打开就有内容。
- `_toggle` 里**保留至少一个展开区**：否则全收起后列表一片空白，用户不知道能点开。
- 折叠用上游现成的 `ExpandReveal`，不自己写 `AnimatedSize`：它已经处理了
  「收起时内容先淡出、高度再收、完全收起后子树移出布局」。
- 箭头复用 `AppIcons.expand`（`caretDown`），收起时 `AnimatedRotation` 转 -90°，
  不新增图标字形（项目图标来自自建子集字体，加字形要重生成）。
- 标题行 44 dp 最小高度，和渠道胶囊一致。
- 文案三个 key，中英同步，ARB 里带 `placeholders` 声明。

**为什么 key 用 `ValueKey(shown.id)`**：换渠道必须重置展开集合，否则从 aill 切到寻梦会
带着上一个渠道的厂商枚举（枚举值可能不存在于新渠道，导致一段都不展开）。

**验证**：`0001+0003+0004+0005` 与 `0001+0004+0005` 两条链在 1.8.2 上 `--fuzz=0`
干净应用，落地逐字节等于 `changed-files/model_sheet.dart`；`l10n_merge.py --check` 通过。
**未验证**：无 Flutter SDK，`flutter analyze`/`flutter test` 未跑；折叠动画手感、圆角
对齐、读屏播报需要真机。

## 11. 0006：选择器跨渠道搜索

`0005` 让列表变矮了，但「知道模型名、不知道在哪个渠道」时仍要四步：选渠道 → 找厂商 →
展开 → 翻卡。搜索一步到位。

**改动**（依赖 `0005`，三个文件）：

- `model_sheet.dart`：`_query` + `TextEditingController`，`SearchCapsule` 放渠道筛选上方；
  有搜索词时跳过渠道筛选，渲染 `_SearchResults`（平铺、无分区标题）。
- `view_zh.arb` / `view_en.arb`：`viewModelSearchHint`、`viewModelSearchEmpty`（带 `{query}`）。

**归一化**：`toLowerCase()` 后把所有 `空格 / _ / -` 删掉再比较，两侧都归一 ——
所以 `glm 5.3`、`glm-5.3`、`GLM_5.3` 等价。**不要**对原始串直接 `contains`，
不然带连字符的 id 搜不到。

**排序**：先按 rank（0 开头命中 / 1 包含 / 2 渠道名命中），同 rank 用**目录原下标**
而不是名字，搜 `kimi` 时 `kimi-k3` 不会掉到 `xx-kimi-lora` 后面。

**为什么搜完清空**：选中后如果还停在搜索结果，用户会以为没选上。清空并切到该模型
所在渠道，界面回到正常折叠视图，选中的卡就在展开区里。

**验证**：真实清单（5 渠道 / 91 模型）跑过 9 组查询；两条链 `--fuzz=0` 零 `.rej`，
落地逐字节等于 `changed-files/model_sheet.dart`；`l10n_merge.py --check` 通过。
**未验证**：`flutter analyze` / widget 测试未跑（无 Flutter SDK）；键盘弹出时列表是否
被挤压、清空按钮与光标行为需真机。

## 12. 未覆盖的部分

- 整包 `packages/dsh_remote` 的测试依赖 `sqlite3` 构建钩子，在 ARM64 容器内需要下载
  `libsqlite3.arm64.linux.so`，该下载在当前网络不可达，因此只跑了隔离包的关闭语义用例。
- 真机断连恢复（锁屏、Wi-Fi↔移动数据、飞行模式）需要在设备上验证，
  本仓库的 APK 即为此准备。
