# 更新日志

本仓库只记录相对上游的修补构建；上游本身的更新日志见
[上游 Release](https://github.com/ccch1mneyyy/dsh-Go/releases)。

## v2.3.3-r39 — 上下文自动压缩（双包）

- **上下文自动压缩**：超过 token 阈值（`thresholdTokens`）或上下文窗口比例
  （`thresholdRatio`）时，自动把较早的会话历史交给摘要模型压成一条 checkpoint 消息；
  最近 N 个用户轮次（`retainTurns`）与尾部 token 保留原文。手动入口 `/compact` 继续可用。
- **摘要必须保留**：用户目标与约束、已确认的关键参数与结论、未完成待办；配置里的
  `summaryMustKeep` 追加额外条目。摘要后预计上下文超过 `maxContextTokens` 时拒绝提交。
- **失败回退**：摘要调用失败、摘要不更小或超限时原上下文保持不变，`compaction/end`
  带错误，自动流程继续；每次压缩成功/失败都向 `$DSH_HOME/dsh-app/compaction.log`
  追加一行 JSONL。
- **集中配置**：`$DSH_HOME/dsh-app/context-compaction.json`，首次运行自动写入默认值；
  字段与验证说明见 `docs/context-compaction.md`。
- **实现**：新增 `runtime/context-compaction/index.js`（基于上游
  `@deepseek-ai/dsh-compaction-basic`，由 `scripts/inject-plugins.py` 覆盖注入 rootfs 的
  `opt/dsh/node_modules/@deepseek-ai/dsh-compaction-basic/lib/index.js`），以及
  `runtime/tests/context-compaction.test.mjs`（10 项验证场景）。
- 构建元数据：`RELEASE_TAG=v2.3.3-r39`，APK 名 `dsh-go-2.3.3-arm64-r39-*.apk`，
  `PATCH_SUFFIX="-r39"`。

## v2.3.3-r38 — 修复网关模型写不进 DSH 对话渠道（双包）

- **根因**：`ModelChannelActions.save()` 只写宿主机的渠道表
  `model-channels.json`（供外部 agent 使用），DSH 引擎对话读的自定义模型渠道
  必须另外调用 `ModelChannelActions.giveToDsh(...)` 写入（并 `noteModelChannelDsh`
  绑定）。之前漏调了这一步，所以渠道管理里能看到 Magpie，模型选择器里没有。
- **修复**：「接入对话」在 `save` 后调用 `giveToDsh` 把网关地址、密钥与模型
  写进引擎自定义渠道（provider = Magpie，OpenAI Completions，`/v1` 基址）；
  对已经在宿主机表里但还没写进 DSH 的存量渠道（如 r37 点过的），自动用
  `rotate-key` 取一次新 secret 补齐写入，再次点「接入对话」即可自愈。
- 其余与 v2.3.3-r37 相同。
- 构建元数据：`RELEASE_TAG=v2.3.3-r38`，APK 名 `dsh-go-2.3.3-arm64-r38-*.apk`，
  `PATCH_SUFFIX="-r38"`。

## v2.3.3-r37 — 修复「接入对话」创建调用密钥失败（双包）

- **根因**：magpie 调用密钥新建接口是 `POST /api/caller-keys/add-key`，之前误用了
  改已有密钥的 `save`，空 key 被服务端拒绝，导致密钥列表一直为空、接入对话失败。
- **修复**：改调 `add-key`（已在真 magpie 进程实测 HTTP 200 返回 `sk-magpie-…`）；
  「接入对话」拉模型增加直连 `GET /v1/models` 兜底；失败提示附带具体原因，不再只给
  笼统提示。
- 其余与 v2.3.3-r36 相同（内置 magpie 网关与 bun、原生管理页、打开管理界面、
  一键接入对话等）。
- 构建元数据：`RELEASE_TAG=v2.3.3-r37`，APK 名 `dsh-go-2.3.3-arm64-r37-*.apk`，
  `PATCH_SUFFIX="-r37"`。

## v2.3.3-r36 — 内置 bun 修复 magpie 插件无法安装（双包）

- **根因**：magpie 的插件宿主需要 Bun 运行时（v1.5.0），默认在第一次用插件时
  从 GitHub 下载 `bun-linux-aarch64.zip`；手机上访问 GitHub 失败，插件安装卡住。
- **修复**：bun v1.5.0（linux-aarch64，142 MB）随 rootfs 内置到
  `opt/dsh-go/magpie/bun`（CI 下载 zip，SHA-256 钉死校验），桥 `lib/magpie.js`
  启动网关时设 `MAGPIE_BUN=/opt/dsh-go/magpie/bun`，magpie 不再联网下载。
- **注入脚本**：`inject-plugins.py` 新增 `--magpie-bun`，manifest 记录
  `magpieBunBytes` / `magpieBunSha256`。
- 其余与 v2.3.3-r35 相同：内置 magpie 网关、原生管理页、打开管理界面
  （登录授权/签到助手/路由分组）、一键接入对话、模型手动勾选测试通断、断连恢复、
  厂商分区与搜索、思考模式胶囊、提示词增强、模型/技能管理、Agent 卸载清理、
  归档会话强制删除、存储空间清理、回答版本树、操作审计、存储管理；仍不含用量与
  费用、长期记忆。
- 构建元数据：`RELEASE_TAG=v2.3.3-r36`，APK 名 `dsh-go-2.3.3-arm64-r36-*.apk`，
  `PATCH_SUFFIX="-r36"`。

## v2.3.3-r35 — 中转网关页加「打开管理界面」入口（双包）

- 中转网关页在网关运行后新增「打开管理界面」一行：一键用系统浏览器/内置
  Custom Tab 打开 magpie 自带 Web UI（`http://127.0.0.1:<管理端口>/?k=<webKey>`），
  **跳转登录（OAuth）获取 API Key、签到助手、路由分组**等完整功能都在 magpie
  Web UI 里；原生页 v1 只覆盖「预设 + API Key」与用量摘要。
- 其余与 v2.3.3-r34 相同：内置 magpie 网关（rootfs `opt/dsh-go/magpie/magpie`，
  覆盖升级同步）、多供应商聚合、原生管理页、一键接入对话、模型手动勾选测试通断、
  断连恢复、厂商分区与搜索、思考模式胶囊、提示词增强、模型/技能管理、Agent 卸载
  清理、归档会话强制删除、存储空间清理、回答版本树、操作审计、存储管理；仍不含
  用量与费用、长期记忆。
- 构建元数据：`RELEASE_TAG=v2.3.3-r35`，APK 名 `dsh-go-2.3.3-arm64-r35-*.apk`，
  `PATCH_SUFFIX="-r35"`。

## v2.3.3-r34 — 修复覆盖升级后 magpie 网关二进制缺失（双包）

- **根因**：App 升级引擎时只同步白名单目录（`EngineUpgrade.kt` 的
  `ENGINE_PATHS`：`opt/dsh`、`opt/node`、`opt/dsh-go`、`etc/dsh-app` 等），
  覆盖安装（已有 rootfs 的用户）不会解压整个新 rootfs，`opt/magpie/magpie`
  不在白名单里，于是 r33 上桥 spawn 网关失败，设置页停在「已开启，等待启动」。
- **修复**：magpie 二进制改注入 `opt/dsh-go/magpie/magpie`（`opt/dsh-go` 整树
  随升级同步），桥 `lib/magpie.js` 的二进制路径同步改为该路径。
- 其余与 v2.3.3-r33 相同：同步上游 2.3.3、内置 magpie 中转网关（多供应商聚合、
  原生管理页、一键接入对话）、模型手动勾选测试通断、断连恢复、厂商分区与搜索、
  思考模式胶囊、提示词增强、模型/技能管理、Agent 卸载清理、归档会话强制删除、
  存储空间清理、回答版本树、操作审计、存储管理；仍不含用量与费用、长期记忆。
- 构建元数据：`RELEASE_TAG=v2.3.3-r34`，APK 名 `dsh-go-2.3.3-arm64-r34-*.apk`，
  `PATCH_SUFFIX="-r34"`。

## v2.3.3-r33 — 内置 magpie 中转网关（双包）

- **内置 magpie 中转网关**（`0023-magpie-gateway.patch` + rootfs 注入）：把
  [yetone/magpie](https://github.com/yetone/magpie)（MIT，Go 静态二进制
  `magpie-cli-linux-arm64` v0.1.7708，CI 下载并校验 SHA-256）装进 rootfs
  `opt/magpie/magpie`，由引擎桥 `runtime/bridge/dsh-go-bridge/lib/magpie.js`
  管理生命周期（默认关闭；开启后随引擎启动，引擎停止时一并退出）。
- **桥接路由** `/dsh-go/v1/magpie/{status,start,stop,config,key}`；配置存
  `$DSH_HOME/dsh-app/magpie/config.v1.json`（enabled / 管理端口 8318 /
  网关端口 8321 / webKey），magpie 数据目录重定向到
  `$DSH_HOME/dsh-app/magpie/home`，rootfs 重解压不丢账号。
- **设置 › 中转网关**（`SettingsPageId.magpieGateway`，Dart 原生完整管理页）：
  状态卡（运行/内存/开关/重启/端口编辑）、供应商列表（从 magpie 预设目录
  添加，`POST /api/provider/save`）、调用密钥列表、今日用量摘要（请求数 /
  花费）、一键「接入对话」（自动创建 magpie 调用密钥并把
  `http://127.0.0.1:<网关端口>/v1` 注册为模型渠道，模型列表实时从网关拉取）。
  仅本机引擎支持；远程引擎显示不可用。
- **注入脚本**：`inject-plugins.py` 新增 `--magpie-bin`（校验 ELF 头），
  manifest 记录 `magpieBytes` / `magpieSha256`；`PATCH_SUFFIX="-r33"`；
  `BRIDGE_ENTRY_FILES` 加入 `lib/magpie.js`。
- **l10n**：`magpie_*.arb` 六语言 + 搜索词 `searchKwMagpieGateway`；l10n 检查
  117 parts / 12112 keys 通过。
- **测试**：桥接 `runtime/tests/magpie.test.mjs`（配置校验、假二进制启停、
  路由守卫，3 项）；`packages/dsh_client/test/magpie_api_test.dart`（状态解析、
  404→null、错误映射、config 载荷、启停路由，5 项）；app 侧
  `magpie_state_test.dart`（JSON 解析）与 `index_sync_test.dart` 中转网关页
  （zh/en 双语）。
- 已知边界：仅本机引擎；不覆盖 magpie 的路由分组 UI（可用其 Web UI）；
  APK 体积 +≈50 MB（二进制 120 MB，xz 压缩后）。
- 构建元数据：`RELEASE_TAG=v2.3.3-r33`，APK 名 `dsh-go-2.3.3-arm64-r33-*.apk`，
  `PATCH_SUFFIX="-r33"`。

## v2.3.3-r32 — 移除长期记忆插件（双包）

- 移除 `dsh-go-memory` 原生插件（目录、注入脚本、rootfs manifest、overlay 与发布说明），
  rootfs 预装插件恢复为 `dsh-go-model-organizer` 与 `local-skill-manager`。
- 其余与 v2.3.3-r31 相同：同步上游 2.3.3、模型管理编辑模式「测试选中」通断、
  回答版本树、操作审计、存储管理、提示词增强修复；不包含用量与费用。
- 构建元数据：`RELEASE_TAG=v2.3.3-r32`，APK 名 `dsh-go-2.3.3-arm64-r32-*.apk`，
  `PATCH_SUFFIX="-r32"`。

## v2.3.3-r31 — 同步上游 2.3.3 + 长期记忆/网状记忆库 + 模型手动测试通断 + 移除用量与费用（双包）

**同步**

- 同步上游 DSH Go `v2.3.3`（2026-12-23 发布）：Skydive 后台屏、操控权限统一管理、
  主屏/语音默认、连接状态刷新等；补丁链在 v2.3.3 源码上全部 `--fuzz=0` 通过。

**移除**

- 删除「用量与费用」功能（原 `0014` 补丁）：移除 `usage_cost_*.arb`、`usage_cost_page.dart`、
  `usage_records_state.dart`、`usage_records_api.dart`、桥接 `/dsh-go/v1/usage/records`
  （`usage-records.js`、能力声明、路由、测试）及设置索引/搜索词；`0016`（审计）与 `0019`
  （编译修复）按无用量入口的状态重新生成。

**新增**

- 原生插件 `dsh-go-memory`（长期记忆 / 网状记忆库）：
  - 长期记忆支持手动新建/编辑节点与自动提炼（每轮结束用默认模型蒸馏，模型不可用时启发式兜底），
    面板内也可「从当前对话提炼」；
  - 网状记忆库：节点（标题/正文/标签）、连边（关系/权重）、向量维度（8–512，字符 n-gram 哈希嵌入）、
    检索权重（标题/正文/标签/向量/连边/新近度）、搜索调试（总分与分项得分、是否会注入）；
  - 请求时通过 `systemPrompt.context` 自动注入相关记忆（可开关、topK、最低分、字符上限）；
  - 节点列表支持标题/正文/标签筛选、多选标签过滤（任一/全部），卡片就地编辑标题、正文与标签；
  - 数据保存在 `$DSH_HOME/dsh-app/memory/memory.v1.json`（原子写）。
- 模型管理（`dsh-go-model-organizer@0.4.5`）编辑模式新增「测试选中 N」：勾选任意模型后可跨渠道
  只测试所选模型的通断。

**构建**

- `RELEASE_TAG=v2.3.3-r31`，APK 名 `dsh-go-2.3.3-arm64-r31-*.apk`，`PATCH_SUFFIX="-r31"`，注入
  `dsh-go-memory` 到 rootfs 与 `dsh-web.patch.yml`；移除 `0014` 后补丁链为 `0001,0003..0013,0015..0022`。

## v2.3.0-r30 — 修复已打开对话的提示词增强预设来源（双包）

**修复**

- r29 的 0021 用 `newChatPresetToApply(ref.read(agentPresetsProvider).value, null)` 取
  预设；但 `agentPresetsProvider` 是 `FutureProvider.autoDispose`，只有新对话页
  `new_chat_options` 在 watch，进入已有对话后值为 null，`newChatPresetToApply` 返回
  null，`createSession()` 仍回退到失效的 `agent-preset-registry.selectedDefault`
  （armor-n35），于是还是 `agent-preset/not-found`。
- 0022：`_enhancePrompt` 先读 `sessionModesProvider(sessionId).agentPreset`（来自该会话的
  projections）；新对话或无值时再走 `newChatPresetToApply(presets, picked)`，最后兜底
  `standard`。`enhancePromptWithModel` 的 `agentPreset` 参数保持。
- 构建元数据：`RELEASE_TAG=v2.3.0-r30`，APK 名 `dsh-go-2.3.0-arm64-r30-*.apk`，
  `PATCH_SUFFIX = "-r30"`。

## v2.3.0-r29 — 修复提示词增强：临时会话未带 Agent 预设（双包）

**修复**

- 提示词增强在 `agent-preset-registry.selectedDefault` 指向一个不可用的预设
  （如 `armor-n35`，其插件未加载）时直接失败：`enhancePromptWithModel` 调
  `client.createSession()` 时没有传 `agentPreset`，引擎回退到失效的默认预设并报
  `agent-preset/not-found`。现在 `_enhancePrompt` 用 `newChatPresetToApply(...)` 取
  到和新对话一样的有效预设，传给临时会话；普通新对话原本就走这个回退，所以只有
  提示词增强失效。
- 新增 `0021-prompt-enhance-agent-preset.patch`，在 root / noroot 两个包的补丁链都加。
- 构建元数据：`RELEASE_TAG=v2.3.0-r29`，APK 名 `dsh-go-2.3.0-arm64-r29-*.apk`，
  `PATCH_SUFFIX = "-r29"`。

## v2.3.0-r28 — 同步上游 v2.3.0 + 模型管理错误详情复制 + 工作区修复（双包）

**同步与修复**

- 同步上游 DSH Go `v2.3.0`（2026-12-22 发布）：更新 `upstream.env` 基线、源码 SHA-256、
  官方 APK 运行环境来源和构建版本号；`0001..0020` 全部保留。
- `0011` 针对 v2.3.0 的 `hub.js` 重新生成：v2.3.0 新增了 `dshCliEnv`、`catalog-filter`、
  `dsh-history` 等导入与 dispose 逻辑，旧的两个 hunk 不再匹配；新补丁保留卸载按钮、
  清理聊天/凭据、关闭会话与 `#uninstalling` dispose 逻辑。
- 模型管理插件：错误详情区新增「复制错误详情」按钮（此前 label 写成 {zh,en} 对象导致
  被 App 视图解析为“按钮无法显示”，现改为按当前语言输出字符串），一键复制当前展示的
  全部错误文本并提示已复制。
- 保留 `0020` 工作区展开修复、`0018/0019` 审查与编译修复。
- 构建元数据：`RELEASE_TAG=v2.3.0-r28`，APK 文件名 `dsh-go-2.3.0-arm64-r28-*.apk`，
  `PATCH_SUFFIX = "-r28"`（rootfs plugin 更新后旧版需重新解包）。

## v2.2.0-r27 — 修复存储空间清理工作区展开闪退 + 模型管理错误详情可复制（双包）

**修复**

- 模型管理 › 错误详情区增加「复制错误详情」按钮：一键复制当前列出的全部错误文本（模型名/渠道 + 错误内容），无错误时提示「没有错误详情可复制」。
- `0020` 存储空间清理 › 工作区展开闪退：工作区原来递归列出所有文件与嵌套目录（本机
  约 40 万文件 / 4 万目录），点开 ExpansionTile 一次构建全部行导致 UI 卡死/闪退。
  改为只列 `/root/workspace` 顶层条目：文件逐条，目录汇总大小与最新修改时间（整个
  目录可勾选删除，删除保留确认）。同时修正 `report.otherBytes` 统计与工作区组合计。
  `0001..0019` 保持不变。
- 构建元数据：`RELEASE_TAG=v2.2.0-r27`，APK 文件名 `dsh-go-2.2.0-arm64-r27-*.apk`，
  补丁列表追加 `0020-workspace-crash-fix.patch`；`PATCH_SUFFIX = "-r27"`（rootfs 里
  模型管理插件也更新，runtimeVersion 追加 `-r27`，旧版升级重新解包 runtime）。

## v2.2.0-r26 — 用量与费用 + 回答版本树 + 操作审计 + 存储管理（双包）

**新增**

- `0014` 用量与费用：
  - 设置 › 通用新增「用量与费用」页与设置搜索项（六语言文案），可按日/按月查看
    总 Token、估算费用、未定价记录与模型明细，并按时间/模型筛选（默认只显示最近
    记录，超过上限时提示）。
  - 桥接新增 `/dsh-go/v1/usage/records`（GET/POST），本地 `usage.v1.jsonl` 账本只记
    token 计数与模型/会话标识，不存消息正文；写入校验字段类型与时间，读取跳过坏行、
    保留最新 N 条并保持时间顺序。
  - 费用估算：优先使用配置的 provider/model 单价，否则回退 DeepSeek flash/pro 官方
    峰值美元牌价；按币种分别累计，未定价模型仍统计 Token。
- `0015` 回答版本树：
  - 同一回答的重答/编辑版本在对话里汇成版本树，从消息操作打开「回答版本树」页，
    可在版本间切换并并排对比两版回答的逐行差异（长内容截断并提示）。
- `0016` 操作审计：
  - 设置 › 通用新增「操作审计」页（权限页也提供入口），支持按分类/结果/时间范围/
    关键词筛选，查看详情并导出 JSONL。
  - 桥接新增 `/dsh-go/v1/audit/events` 与 `/dsh-go/v1/audit/export`，按月写
    `audit-YYYY-MM.jsonl`；记录权限、工具、插件操作及结果，仅保存白名单元数据，
    不记对话正文、工具参数、Key、Token 或 Cookie；重复事件去重，同时观察引擎的
    tool/approval/permission 与插件管理事件。
- `0017` 存储管理：
  - 存储空间清理升级为可勾选管理页：存储概览（占用合计/可清理/其他数据/运行环境）、
    按修改时间筛选（全部/7/30/90 天/自定义）、分类分组与逐项勾选、批量清理确认与
    部分结果提示。
  - 可清理组：应用缓存、临时文件、图片快照、市场/工坊目录缓存、引擎缓存、引擎
    追踪日志/诊断快照、审计日志；其他数据组（附件、工作区、技能、插件、备份）仅在
    手动勾选后删除，删除后不可恢复；插件仅可移除可卸载项，技能/备份走对应管理器。

**打包与发布元数据**

- 补丁链：root `0001+0003+0004..0017`，无 root `0001+0004..0017`。
- `scripts/inject-plugins.py`：注入桥接新增 `lib/index.js`、`lib/usage-records.js`、
  `lib/audit.js`，保留 `lib/session-deletion.js`；prebuilt rootfs 缺少的新桥接文件
  会追加进 rootfs 归档；`PATCH_SUFFIX = "-r26"`，manifest 与 rootfs
  `etc/dsh-app/runtime.json` 的 runtimeVersion 均追加 `-r26`，`patchedBridge` 摘要
  覆盖全部注入文件（本版 50 个）。
- 工作流：`RELEASE_TAG=v2.2.0-r26`、标题/APK 文件名（`dsh-go-2.2.0-arm64-r26-root.apk`
  / `-noroot.apk`）、两个 matrix 补丁列表、Release 说明与 l10n 键检查
  （`usageCostTitle`、`auditTitle`、`chatReplyVersionTree`、`storageCleanupOverview`）
  同步更新；README 更新补丁表、版本说明与 r26 产物表。

### 本机核验

- 补丁链：在 r25 基线副本上按 0014→0017 顺序 `patch -p1 --fuzz=0 --dry-run` 全部通过，
  实际应用后零 `.rej`，与 r26 工作树逐字一致。
- `python3 app/tool/l10n_merge.py --check`：115 parts / 11817 keys。
- `node --test`：usage-records、audit、session-deletion-route、session-deletion-core、
  bridge-package 共 63/63 通过。
- 注入：在官方 2.2.0 runtime 副本上注入 50 个桥接文件，manifest 与 rootfs runtime.json
  均为 `-r26`；rootfs 内 `lib/index.js`、`lib/usage-records.js`、`lib/audit.js`、
  `lib/session-deletion.js` 与源码 SHA-256 一致；`patchedBridge` 摘要与源码重算一致；
  第二次运行 no-op；`python3 tooling/check_runtime_bundle.py arm64` 通过。

## v2.2.0-r25 — 归档会话强制删除 + 存储空间清理（双包）

**新增**

- `0012` 归档会话强制删除：
  - 归档会话操作面板新增「强制删除」；普通删除因运行状态/活动目标/定时任务/归档中
    被拒后，失败弹窗里也能直接转「强制删除」。
  - 桥接 `/dsh-go/v1/sessions/delete` 接受 `{sessionId, force: true}`，且仅当会话在
    `workspaceRegistry.archivedSessionIds` 中才放行（否则 409 `not-archived`）；
    force 模式跳过 `dshGoValidateForDeletion`、活动目标与定时任务检查，先停该会话的
    定时任务并尽力 dispose 运行中 agent，再删除日志与子代理树。
  - 引擎删除接缝 `runtime/session-deletion/core.mjs` 支持 `{force: true}`；
    `inject-plugins.py` 同步把 core.mjs 注入 rootfs 的
    `opt/dsh/node_modules/@deepseek-ai/dsh-session-persistence-jsonl/lib/dsh-go-deletion.mjs`，
    并把桥接 `lib/session-deletion.js` 一并替换；runtimeVersion 追加 `-r25`。
  - App 端删除控制器/客户端支持 `force`，测试覆盖 route/core/状态与归档页 UI。
- `0013` 存储空间清理：
  - 设置 › 通用新增「存储空间清理」，并在设置搜索登记「存储空间清理」（六语言文案）。
  - 分类统计与一键清理：应用缓存、临时文件、图片快照缓存、市场目录/工坊目录缓存、
    引擎缓存、引擎追踪日志与诊断快照；对话、附件、技能、备份、设置和运行环境不动。
  - 清理前弹出确认框，显示合计与逐项大小，完成后提示释放空间并刷新列表。

### 本机核验

- 完整补丁链 `0001+0003+0004..0013` 在 v2.2.0 源码上 `--fuzz=0` 零 `.rej`。
- `node --test`：session-deletion-route + core 47/47 通过，agent-host-install 24/24 通过。
- `python3 app/tool/l10n_merge.py --check`：113 parts / 11743 keys。
- 注入测试：rootfs 内 `dsh-go-deletion.mjs` 与 `core.mjs`、`session-deletion.js`
  与源码 SHA-256 一致；manifest 与 rootfs runtime.json 均为 `-r25`；第二次运行 no-op；
  `check_runtime_bundle.py arm64` 通过。

## v2.2.0-r24 — 修复 Agent 卸载（unknown op uninstall）+ 卸载时清空聊天与凭据（双包）

**问题**：r23 的卸载请求返回 `unknown op uninstall`。原因：APK 里打包的 runtime rootfs
自带一份预编译的 `opt/dsh-go/dsh-go-bridge`（与上游源码相同），0011 补丁只改了源码树，
没有同步进 rootfs，设备运行时用的仍是旧桥。

**修复**：

- `scripts/inject-plugins.py` 现在会把 `runtime/bridge/dsh-go-bridge/lib/agents/` 与
  `lib/vendor/agent-backends/` 的打补丁源码替换进 rootfs 的
  `opt/dsh-go/dsh-go-bridge/`（本版 46 个文件），并把 `runtimeVersion` 追加 `-r24`
  （同时写 manifest 与 rootfs 内 `etc/dsh-app/runtime.json`），旧设备升级后自动重解包。
- 卸载同时清空该 Agent 的聊天记录、登录凭据和 API Key：
  - Claude：删 `~/.claude`、`~/.claude.json`、`~/.claude-custom-oauth.json`、`claude-sdk/`；
  - Codex：删 `~/.codex`（sessions/auth.json/config.toml）；
  - Pi：删 `~/.pi/agent`（auth.json/sessions/models.json）；
  - Antigravity：删 `~/.gemini/antigravity-cli`、`~/.gemini/antigravity`、`~/.gemini/jetski`；
  - 统一清 DSH Go 的 `agents/backends/<id>/` 数据与 `.credentials.yaml` 中该后端 token 引用；
  - 关闭该后端运行中会话、解绑模型渠道、清除自定义 CLI 路径。
- App 端：卸载成功后清除本机对话缓存（`AgentTranscriptCache`）、当前引擎选择/启动引擎
  设置与 `agent_defaults`；修复卸载说明里 `{name}` 未替换；六语言文案改为
  “卸载并清空聊天记录、登录凭据和 API Key”。

### 本机核验

- 在 v2.2.0 源码上重打两条补丁链，`--fuzz=0` 零 `.rej`。
- `node --test runtime/tests/agent-host-install.test.mjs`：24/24 通过（新增清空聊天/
  凭据/凭据库引用用例，测试用隔离 HOME）。
- `python3 app/tool/l10n_merge.py --check`：112 parts / 11713 keys。
- 官方 2.2.0 runtime 注入后 `check_runtime_bundle.py arm64` 通过；
  rootfs 内 5 个关键桥接文件与补丁源码 SHA-256 一致；第二次运行注入为 no-op。

## v2.2.0-r23 — 同步上游 v2.2.0 + Agent 可卸载（双包）

**基线**：`v2.1.2` → **`v2.2.0`**（2026-12-20）。补丁链：

- root：`0001+0003+0004+0005+0006+0007+0008+0009+0010+0011`
- 无 root：`0001+0004+0005+0006+0007+0008+0009+0010+0011`

上游 2.2.0 是一次跨网协同与插件生态升级：蜂巢自建盲中继、WebRTC P2P 直连、内置
DSH Remote 接入与桌面端 SSH 蜂巢；原生插件协议升级到 NA v1.5，外部 Agent 对话页
UI 平权；多后端 MCP 共享与插件门控的 Android 底层能力基建。上游已内置 Android
Shell 的 `root` 后端，因此旧 `0003-root-shell-backend.patch` 被新的
`0003-root-gate-unlock.patch` 取代：只解锁 `RootAccessGate`，让 root 包无需另装
`host-root` 插件即可使用，安全模式与运行维护仍会锁定。

新增 **0011 Agent 可卸载**：

- 主机端：`agent-install.js` 增加 `uninstallAgent`（Claude SDK 删 `claude-sdk/`，
  Codex/Pi 走 `npm uninstall --global`，agy 删单个二进制）；`hub.uninstall` 与
  `commands.js` 的 `uninstall` op 复用 `install-progress` 推送进度；两套共享副本
  （`runtime/bridge/dsh-go-bridge/lib/agents/` 与 `runtime/agent-host/lib/agents/`）
  同步更新。
- 客户端：`AgentChannel.uninstallBackend`、`uninstallAgentBackend`、
  `AgentInstalls.uninstall`；Agent 设置页版本卡片增加「卸载」（带确认、进度、错误提示），
  六个 locale 的 ARB 文案同步补齐。
- 测试：`runtime/tests/agent-host-install.test.mjs` 新增 6 条卸载用例（npm-global
  Codex/Pi、Claude SDK、agy、不支持的 backend），23 条全部通过。

### 本机核验（v2.2.0 源码 + 官方 APK 实跑）

- 源码包 SHA-256：`ccecd978746be821311d0b2c50b032644cac2c586d48f2613f8d6af310a33a`
  （406,326,348 字节，13,892 个条目）。
- 两条补丁链顺序 `patch -p1 --fuzz=0` 全部 OK，零 `.rej`。
- `python3 app/tool/l10n_merge.py --check`：112 parts / 11713 keys。
- 官方 `dsh-go-2.2.0-arm64.apk` 的 runtime 注入：`check_runtime_bundle.py arm64`
  通过；rootfs 201,266,976 → 201,340,276 字节。
- 新增运行时依赖：v2.2.0 的 `runtime/out-root-pty/jniLibs/arm64-v8a/libdsh-pty.so`
  已加入 CI 提取步骤。

**未验证**：APK 由 CI 构建；真机安装、Agent 卸载面板与 root 解锁表现需装包后确认。

## v2.1.2-r22 — 模型管理/技能管理加「插件」胶囊快捷入口（双包）

**基线**：上游 `v2.1.2` 不变；补丁链与 r21 相同。

r21 的两个预装插件面板只在「设置 › 插件」页（`placement = ["plugin"]`），进去要点好几层。
r22 给每个面板的 placement 加上 `chat.panel` 和 `features`：

- `chat.panel` → 输入框上方那一行最末的「插件」胶囊（App 自带，占 8 个 quickAction 之外的
  位置，胶囊行可横向滚动）→ 点一下弹出本会话的插件面板列表，模型管理 / 技能管理直接进。
- `features` → 「全部功能」页也会列出来。
- 面板在对话详情页的「插件」页签里同样可见（该页列所有非 `plugin`-only 的面板）。

改的是 `plugins/*/package.json` 的 `dshGo.contributes.panels[].placement`：
`["plugin"]` → `["plugin", "chat.panel", "features"]`。
workflow 的 push paths 增加 `plugins/**`（改插件清单即可触发构建），release tag → `v2.1.2-r22`。

**未验证**：真机点按后的面板渲染需装 r22 包后确认。

## v2.1.2-r21 — 预装「模型管理」「技能管理」原生插件（双包）

**基线**：上游 `v2.1.2` 不变；补丁链 `0001+…+0010` 不变。

两个 dsh-go 原生插件直接打进 runtime rootfs，不依赖插件市场，装包即用。入口只在
「插件」页（`panels[].placement = ["plugin"]`），不占用输入框上方胶囊行和「＋」面板：

- **模型管理** `dsh-go-model-organizer@0.4.4`（MIT，来源
  [FXT8-8-8/dsh-go-model-organizer](https://github.com/FXT8-8-8/dsh-go-model-organizer)，
  npm tarball SHA-256 `4ddbe6517f27d41397e47520510fb0b6493636b36dc4025051df1d3fabdbf050`）：
  五大类分组、渠道筛选/启停/排序、一键切换、通断测试、批量清理、报错翻译。
  manifest 去掉 `composer.actions`，`models` / `err` 两个面板 placement 固定 `["plugin"]`。
- **技能管理** `local-skill-manager@0.4.4`（本仓库 `plugins/local-skill-manager/`）：
  技能分类、一键启用、更新检查、重复技能清理。manifest 去掉 `composer.tools`，
  `skills` / `dupes` / `skill` 三个面板 placement 固定 `["plugin"]`。

落地方式：`scripts/inject-plugins.py` 在 CI 提取官方 runtime 后流式重写
`rootfs-arm64-v8a.tar.xz`：

- 插件文件放到 `opt/dsh-go/plugins/<name>/`
- `etc/dsh-app/dsh-web.patch.yml` 的 `- insert:` 追加两条按路径加载的条目
  （与 `dsh-go-bridge` 同一机制，每次启动生效，不依赖用户 profile）
- 更新 `manifest.json` 的 `rootfsBytes` / `rootfsSha256` / `tarBytes` / `tarSha256` /
  `uncompressedBytes` / `entries`，并写入 `preinstalledPlugins`

### 本机核验（对官方 2.1.2 APK 的 runtime 实跑）

- `python3 scripts/inject-plugins.py <runtime/out/arm64-v8a>`：rootfs 201,202,480 →
  201,266,228 字节；条目 dir 6724→6729、file 31444→31453、symlink 1681 不变
- `python3 tooling/check_runtime_bundle.py arm64`：
  `runtime verified: arm64 (arm64-v8a), schema 1, 5 files`
- 改后的 `dsh-web.patch.yml` 用 YAML 解析 0 错误，insert 列表含
  `dsh-go-model-organizer`、`local-skill-manager`
- 两个插件 `package.json` 经 dsh-go-bridge `parseManifest()` 校验 `valid=true`，
  panels 全部为 `plugin`，`composer.actions` / `composer.tools` 为空
- 重复执行脚本为 no-op（`already injected`）

**未验证**：本机无 Flutter SDK，APK 由 CI 构建；真机安装与插件面板渲染需装包后确认。

## v2.1.2-r20 — 同步上游 v2.1.2（双包）

**基线**：`v2.1.1` → **`v2.1.2`**（2026-12-19）。

上游 2.1.2 是体验精修与底层解耦更新：Windows 桌面端补齐一键安装器、四步首启向导与
应用内自更新；Agent 扫描与连接控制面从 `dsh web` 解耦；双端可在「设置 → Agent」里给每台
主机单独指定默认启动引擎；蜂巢群管支持解散房间、移出成员与成员改名；单环水晶成员轮盘
重做（浅色模式去暗角、右键秒开、滚轮切人、`Esc` 收起）。同时修掉了 Windows 退出残留
`node.exe`、偶发崩溃（`0xc0000005`/`0xc000041d`）与桌面构建未透传 `DSH_APP_VERSION`
导致本机 `~/.dsh-go/host` 跳过热更新的问题。

**补丁链不变**（root / 无 root 两链，只换基线）：

- root：`0001+0003+0004+0005+0006+0007+0008+0009+0010`
- 无 root：`0001+0004+0005+0006+0007+0008+0009+0010`

### 本机核验（在 v2.1.2 源码上实跑，不是复述上一版）

- 源码包：`https://codeload.github.com/ccch1mneyyy/dsh-go/tar.gz/refs/tags/v2.1.2`，
  SHA-256 `0d45721fc822765ed1ccf94660f23c8b5d11dc28665b1ee523ff6363311192da`
  （405,295,457 字节，13,708 个条目）。
- 补丁可应用性：两条链**顺序实打**（不是各自单独 dry-run），`patch -p1 --fuzz=0`
  全部 OK，零 `.rej`；只有 `RuntimeController.kt.orig` 与 `chat_screen.dart.orig`
  两个备份文件（`patch` 的正常副产物）。
- 关闭语义：上游 v2.1.2 的 `close_semantics.dart` 仍是原来的固定白名单
  （`retryable: shutdown || heartbeat || const [1000, 1001, 1006, 1011, 1012, 1013].contains(code ?? 1006)`），
  `0001` 仍有必要；打完补丁后为
  `shutdown || heartbeat || code == null || (code >= 1000 && code < 4000)`。
- 本地化：`python3 app/tool/l10n_merge.py --check` 通过（110 parts / 11498 keys）；
  `viewModelVendorGroup` / `viewModelSearchHint` / `chatEnhancePrompt` 三个键在
  6 个 locale 的 ARB 里都在。
- 括号平衡：`chat_screen.dart`、`model_sheet.dart`、`prompt_enhance_button.dart`、
  `thinking_mode_pill.dart`、`prompt_enhance.dart` 五个文件的 `{}`/`()`/`[]` 均配平。
- 运行环境包：官方 `dsh-go-2.1.2-arm64.apk`（291,138,237 字节，
  SHA-256 `34af068cfd002d331047fbce7b9b8ff5cb54a04a39e80580a40e750edc9d54e4`）解出
  `assets/runtime/*` 与 4 个 JNI 库放进 `runtime/out/arm64-v8a/`，
  `libtawcroot.so` 放进 `runtime/out-tawcroot/jniLibs/arm64-v8a/`，
  `python3 tooling/check_runtime_bundle.py arm64` 通过
  （`runtime verified: arm64 (arm64-v8a), schema 1, 5 files`）。

**未验证**：本机无 Flutter SDK，编译靠 CI；真机安装与启动表现需装包后确认。

### 构建产物

构建 run 与两个 APK 的大小 / SHA-256 见该 Release 的 `SHA256SUMS` 附件；
本节在构建完成后回填。

**版本**：`v2.1.2-r20`，一个 Release 两个包（`-root` / `-noroot`）。

## v2.1.1-r19 — 提示词增强（补丁 0010）+ 0009 文件名修复

### 提示词增强（0010）

输入框旁（发送键左边那颗 40dp 小件）加一颗「增强提示词」按钮：

- 草稿为空时禁用；点一下用**当前会话的模型**（provider / model / reasoningEffort）
  把草稿改写成清晰、自包含、可直接执行的提示词，并回填到输入框 —— **不发送**。
- 请求期间按钮变转圈并挡住重复点击；成功后输入框拿到焦点，草稿随输入框监听自动保存。
- 失败或超时：原草稿一个字不动，弹出带「重试」的错误提示，可原地重试。
- 请求返回时若已切走会话/草稿，结果丢弃。

模型调用走 DSH 自己：建一个临时会话（`session/create`）→ 设成当前选中的模型
（`session/selectModel`）→ 发增强指令（`session/prompt`）→ 等它说完
（`session/wait`）→ 取最新一条带文本的助手消息 → 把临时会话删掉（删不了就归档）。
当前对话不受影响，也不新建任何模型配置。

改动：新增 `app/lib/state/prompt_enhance.dart`、
`app/lib/ui/chat/widgets/prompt_enhance_button.dart`；`chat_screen.dart`（按钮入口 +
请求状态 + 回填）、`app_icons.dart`（图标）、6 个 `chat_*.arb`（三条新文案：
`chatEnhancePrompt` / `chatEnhancePromptFailed` / `chatEnhancePromptTimeout`）。

### 0009 改名修复

r18 构建在 `Fetch and patch` 步骤失败：`app/lib/ui/chat/widgets/thinking_pill.dart`
这个文件名**上游 v2.1.1 已经有**（它是「思考过程」的展示组件）。r18 的 0009 被 CI 报
`would create the file ... which already exists` 而跳过。本版把 0009 的新文件改名为
`thinking_mode_pill.dart` 并同步 import，补丁照常应用。

### 验证

两条链（含 root `0001+0003+0004+0005+0006+0007+0008+0009+0010`，无 root 去掉 `0003`）
在 v2.1.1 源码上 `--fuzz=0` 零冲突、零 `.rej`；`l10n_merge.py --check` 通过
（3 parts / 944 keys）；括号平衡。**未验证**：本机无 Flutter SDK，编译靠 CI。

### 构建产物

构建 run `50430149961`：两个 APK job 都成功；checksums job 的「Commit if it changed」
因 main 被后续提交领先而非快进失败，已手动把 release 的合并 `SHA256SUMS` 提交回仓库。

- `-root.apk`：291,043,933 字节 / `6140b77882d832d2e3e59c0b0c18868c834118a25bb60ac53dc0fb5b96c71686`
- `-noroot.apk`：291,039,837 字节 / `860c5c50e8cbd07b457320c14ccd0106c52768b3ae7d9f3b0c7b2f26f265b152`

**版本**：`v2.1.1-r19`，一个 Release 两个包（`-root` / `-noroot`）。

## v2.1.1-r18 — 思考模式胶囊（补丁 0009，未出包：文件名与上游冲突）

> 构建在 Fetch and patch 步骤失败（`thinking_pill.dart` 已存在于上游）。见 r19。


**新功能**：在输入框上方的胶囊行里加了一颗**思考模式胶囊**。

- 显示「思考深度 · 高」，左侧灯泡图标，右侧下拉箭头；和权限胶囊同高（34）。
- 只在当前模型有 ≥2 档思考深度时出现；没有可选档位的模型不显示。
- 点一下弹出小弹层，一条分段胶囊列出该模型的全部档位（复用模型选择器里同一个
  `SegmentedPill`），点一档立即生效并收起 —— 走和模型选择器同一个 `onSelected` 路径。
- 沿用现有六语文案（`viewModelEffort` / `effortLabel` / `viewModelEffortLabel`），
  **不新增 ARB 键**。
- 只读（一次性子代理）会话和生成中的回复不显示；与权限胶囊行为一致。

**改动**（两个文件；`0001`–`0008` 都不动 chat_screen，所以两链通用）：
`app/lib/ui/chat/widgets/thinking_pill.dart`（新文件）+
`app/lib/ui/chat/chat_screen.dart`（`_composerPills` 加一颗胶囊）。

**验证**：在 v2.1.1 完整补丁链上 `--fuzz=0` 零冲突、零 `.rej`（含 root / 无 root 两链）；
括号平衡。**未验证**：本机无 Flutter SDK，编译靠 CI 把关。

**版本**：`v2.1.1-r18`（`0001+0003+0004+0005+0006+0007+0008+0009` 含 root；
`0001+0004+0005+0006+0007+0008+0009` 无 root）。

## v2.1.1-r17 — 同步上游 v2.1.1（双包）

**基线**：`v2.1.0` → **`v2.1.1`**（2026-12-18）。

上游 2.1.1 是功能增强与稳定性更新：自定义模型渠道与本地协议互转网关推广到全部
Agent 后端、新增日/俄/西/韩四语界面、Windows 桌面端剪贴板与拖拽上传改进，
以及蜂巢协作/托管主机/远程 SSH 与三端稳定性修复。

### 补丁状态

**八个补丁全部原样可用，没有一个需要重做。**

`0004/0005/0006` 连冲突都没有：上游虽然改过 `model_sheet.dart`，但改的是别处，
三个补丁依赖的 `_VendorSections` / `ModelCardGrid<T>` / `_picker` 结构没动。

### 验证

两条链在 v2.1.1 源码上 `--fuzz=0` **全部零冲突、零 `.rej`**：
含 root `0001+0003+0004+0005+0006+0007+0008`，无 root 去掉 `0003`。
两链 `model_sheet.dart` 逐字节一致；括号/小括号平衡；两个 ARB `json.load` 通过。

**未验证**：本机无 Flutter SDK，编译靠 CI 把关。

**版本**：`v2.1.1-r17`，一个 Release 两个包（`-root` / `-noroot`）。

## v2.1.0-r16 — 同步上游 v2.1.0（双包）

**基线**：`v2.0.0` → **`v2.1.0`**（2026-12-17）。

上游 2.1.0 带来蜂巢 / 蜂群多 Agent 协作（Agent Hive）与 Windows 桌面端客户端。

### 补丁状态

**八个补丁全部原样可用，没有一个需要重做。**

| 补丁 | 状态 |
| --- | --- |
| `0001` 断连恢复 | 可应用 |
| `0003` root 后端 | 可应用 |
| `0004` 厂商分区 | 可应用 |
| `0005` 折叠 | 可应用 |
| `0006` 跨渠道搜索 | 可应用 |
| `0007` 启动修复 | 可应用 |
| `0008` l2s 快路径 | 可应用 |

上游 2.1.0 没有动模型选择器，v2.0.0 上重做过的 `0004/0005/0006` 直接沿用。

### 验证

两条链在 v2.1.0 源码上 `--fuzz=0` **全部零冲突、零 `.rej`**：
含 root `0001+0003+0004+0005+0006+0007+0008`，无 root 去掉 `0003`。
两链 `model_sheet.dart` 逐字节一致；括号/小括号平衡；两个 ARB `json.load` 通过。

**未验证**：本机无 Flutter SDK，编译靠 CI 把关。

**版本**：`v2.1.0-r16`，一个 Release 两个包：
`-root.apk` 288,421,684 字节 / `816ecebfbeec6f88…66b62032f`，
`-noroot.apk` 288,421,684 字节 / `0a5805c8f54885c7…16c2c4fc0`。
两个包大小相同是正常的：`0003` 只改 Kotlin 代码、不增删 native 库。

构建运行 `50042657157`，root / noroot / checksums 三个 job 全部成功。

**上游 tarball 摘要**：`375b03f0fed77c9b474d9d9fab1a1ae6711e75e487bbfca60d10f392963864c5`
（本机 codeload 不可达，由 CI 首次构建算出后回填 `upstream.env`）。

## v2.0.0-r15 — 同步上游 v2.0.0（双包）

**基线**：`v1.9.2` → **`v2.0.0`**（2026-12-15）。tarball
`8b8f77707c77bc0292d7521489ee07cc7f37555ba19827b609f082cf63859abf`（380 MB）。

上游 2.0.0 是大版本：引擎升到 DSH `0.3.0-rc.2`、Android runtime `r17`，
新增多 Agent 后端（Claude Code / Codex / ACP）、电脑端独立主机部署、灵动岛通知。

### 补丁在新基线上的状态

| 补丁 | 状态 |
| --- | --- |
| `0001` 断连恢复 | 原样可用 |
| `0003` root 后端 | 原样可用 |
| `0004` 厂商分区 | **重做**。上游把 `_ModelGrid` 重构成泛型 `ModelCardGrid<T>`，`_VendorSections` 已不存在 |
| `0005` 折叠 | **重做**（依赖 0004） |
| `0006` 跨渠道搜索 | **重做**（依赖 0005） |
| `0007` 启动修复 | 原样可用 |
| `0008` l2s 快路径 | 原样可用 |

`0004/0005/0006` 全部按 `ModelCardGrid<ModelInfo>` 的新接口手工重写，
没有用 fuzz 强套（上一轮 fuzz 曾产生重复类定义）。

### 验证

两条链在纯净 v2.0.0 上 `--fuzz=0` **全部零冲突、零 `.rej`**：
含 root `0001+0003+0004+0005+0006+0007+0008`，无 root 去掉 `0003`。
两链 `model_sheet.dart` 逐字节一致；括号/小括号/方括号平衡；两个 ARB `json.load` 通过；
`groupTitleStyle` / `Pressable` / `AppIcons.expand` / `ExpandReveal` / `SearchCapsule` 等引用符号均存在。

**未验证**：本机无 Flutter SDK，`flutter analyze`、`flutter test`、实际编译都没跑，靠 CI 把关。

**版本**：`v2.0.0-r15`，一个 Release 两个包：
`-root.apk` 287,747,796 字节 / `f9685e413ed8659e…d75967386`，
`-noroot.apk` 287,747,796 字节 / `fe244323ef9831be…2dd87085`。
两个包大小相同是正常的：`0003` 只改 Kotlin 代码、不增删 native 库。

构建运行 `49750806697`，root / noroot / checksums 三个 job 全部成功。
root 日志确认应用了 7 个补丁（含 `0003`），noroot 应用 6 个（不含）。

**上游 tarball 摘要**：`0bfda2a19f642247a820695510653b2c28fec489cee47cf0469042172693f85e`
（本机 codeload 不可达，由 CI 首次构建算出后回填 `upstream.env`）。

## v1.9.2-r14 — 同步上游 v1.9.2（双包）

**基线**：`v1.8.2` → **`v1.9.2`**（2026-12-13）。tarball
`d3160074b9c826bd0539123d7cdeaae728e2806f77d3f0ecf882c8458ef259c5`（379 MB）。

### 补丁在新基线上的状态

| 补丁 | 状态 |
| --- | --- |
| `0001` 断连恢复 | **重做**。上游 1.9.2 仍是 6 码白名单（`1000/1001/1006/1011/1012/1013`），
发布说明里的「远程连接自动恢复」是连接管理器层的退避重连，不覆盖 1002/1003/1008/1015 与空关闭码。 |
| `0003` root 后端 | 原样可用 |
| `0004` 厂商分区 | 原样可用 |
| `0005` 折叠 | **重做**。`model_sheet.dart` 被上游改动（在 `SheetTitleBar` 后插入 OpenAI 订阅重试按钮），ARB 也涨了 51/16 行 |
| `0006` 跨渠道搜索 | **重做**（依赖 0005）。 |
| `0007` 启动修复 | 原样可用 |
| `0008` l2s 快路径 | 原样可用 |

### 上游 1.9.2 的主要变化

- MCP 服务器与连接器账号全部搬进 App（插件 → 连接器与 MCP）
- 切网后远程连接自动退避重连
- 升级后残留锁的剩余情况自动接管

### 验证

两条链（含 root：`0001+0003+0004+0005+0006+0007+0008`；无 root：去掉 `0003`）
在纯净 v1.9.2 上 `--fuzz=0` **全部零冲突、零 `.rej`**；`model_sheet.dart` 两链结果逐字节一致；
括号/小括号平衡；两个 ARB `json.load` 通过。

**未验证**：本机无 Flutter SDK，`flutter analyze` / `flutter test` / 实际编译都没跑，
依赖 CI 编译把关。

**版本**：`v1.9.2-r14`，一个 Release 两个包：
`-root.apk` 285,301,850 字节 / `8df5c6df7e15ff17…6881b801`，
`-noroot.apk` 285,297,754 字节 / `a5c3a28949710f8d…7287e97c`。
构建运行 `49235425175`，root、noroot、checksums 三个 job 全部成功。

## v1.8.2-r13 — 两个变体合并到同一个 Release

**改动**：以前 root 版和无 root 版各占一个 Release（r11 / r12），现在同一次构建把两个
APK 发进**同一个 Release**，一个页面两个下载。

- 工作流顶层新增 `RELEASE_TAG` / `RELEASE_TITLE`，矩阵只留变体、文件名与补丁集。
- 矩阵串行（`max-parallel: 1`）：第一个变体创建 Release，第二个把 APK 传进去。
- Release 说明改写成一张对照表，直接说清两个包的区别。
- 新增 `Put the merged checksums into the release`：`checksums` job 合并两个包的摘要后，
  把完整 `SHA256SUMS` 覆盖回 Release 附件（以前 Release 里只有先构建那个包的一行）。

**产物**：`dsh-go-1.8.2-arm64-r13-root.apk`（240,072,478 字节，
`986fa2761ba8fc84…ac6b3193`）与 `dsh-go-1.8.2-arm64-r13-noroot.apk`（240,068,382 字节，
`4c101757656667c2…3f24f391`），同属 Release `v1.8.2-r13`。

**顺带修好**：先前一次多余的构建重建了 r9–r12，而它的 checksum 推送在分支上撞了车，
于是表里四个摘要与实际 APK 对不上。已按 Release 里 APK 的真实摘要重建整张表（22 行，
同时补上一直漏登记的四个 1.7.0 包），并覆盖回 Release 附件。

## v1.8.2-r11 / r12 — 启动提速第二步：空 l2s store 不再遍历 rootfs（补丁 0008）

**0007 生效后仍有 24.8 秒。** 日志显示 launch method 已经是 tawcroot，但前一行为：

```
direct: moved 78 PRoot links to real files in 18724 ms
```

78 个链接花了 18.7 秒。`L2sMigration.run()` 只在 **store 不存在**时提前返回；PRoot 搬完
最后一个链接名后会留下空目录 `root/.l2s`（实测 0 个条目），于是判定为「有 store」，
每次启动都完整遍历 rootfs 一遍 —— `/root/nuclei-templates` 有 14965 个文件。

**修复**（只改 `L2sMigration.kt`）：store 目录存在但**为空**时也走快速路径。空 store 里
没有任何条目，遍历能找回的链接数必然是 0，没有副作用。目录读不出来时仍返回 false，
走原来的遍历，让真正的 IO 错误暴露出来。

**版本**：`v1.8.2-r11` = `0001+0003+0004+0005+0006+0007+0008`（含 root）；
`v1.8.2-r12` = `0001+0004+0005+0006+0007+0008`（无 root）。

**验证**：补丁在 1.8.2 的原始 `L2sMigration.kt` 上 `--fuzz=0` 干净应用，落地逐字节一致。
**真机实测**（装 r9/r10 后手动删掉空的 `/root/.l2s`）：启动 **24,775 ms → 10,290 ms**，
`direct: moved 78 PRoot links to real files in 18724 ms` 这一行消失。`0008` 就是把这个手工
操作固化进代码，`.l2s` 再次被生成也不会退回去。
**未验证**：Kotlin 未编译；剩余约 10 秒是 Node 引擎自身启动成本，不属 App 层。

## v1.8.2-r9 / r10 — 启动修复：转换做完后不再永久跳过 tawcroot（补丁 0007）

**现象**：启动要 26–51 秒。诊断里 `currentExecutionMode: proot`、
`directEngineFallbackReason: tawcrootFailed`、`tawcEngineEnabled: false`。
tawcroot 正常是 6–9 秒。

**根因**（诊断日志逐条对上）：

```
start failed: .../rootfs/root/nuclei-templates          ← 首次失败
tawcroot: turned 6682 linked names into files in 19389 ms  ← 迁移 19.4 秒
tawcroot fallback: tawcroot failed to start before...   ← 之后每次直接跳过 tawcroot
startup: dsh 26050 ms / 51628 ms                         ← 全程 PRoot
```

`/root/nuclei-templates` 有 **14965 个文件**。`TawcrootLinks` 把 tawcstore 里的链接名
转回真实文件要 19 秒，跨过了启动截止时间，于是 App 把该运行时记进
`tawcEngineFailedRuntime`，此后每次启动都用 PRoot。而转换**已经做完了**（
`pending()` 为 false，链接仓库已删），那条记录早已没有要防的东西，却仍然生效。

**修复**（只改 `RuntimeController.kt`）：读取这条记录时先判断转换是否还待完成 ——
待完成就保留（原有行为不变），已完成就清掉并记录一行日志，本次重新试 tawcroot。
任何探测失败都退回「保留记录」，不会因为读不出来而错误清除。

**版本**：`v1.8.2-r9` = `0001 + 0003 + 0004 + 0005 + 0006 + 0007`（含 root）；
`v1.8.2-r10` = `0001 + 0004 + 0005 + 0006 + 0007`（无 root）。

**验证**：补丁在 1.8.2 的原始 `RuntimeController.kt` 上 `--fuzz=0` 干净应用；
改动后括号平衡（389/389、1043/1043）。
**未验证**：无 Flutter/Android 构建环境，Kotlin 未编译、未跑测试；真机启动耗时
需要装 r9/r10 后看诊断里的 `startup` 行确认。

## v1.8.2-r9 / r10 — 固定签名，不再一版一换

**问题**：`Convert AAB to signed universal APK` 那一步每次都跑 `keytool -genkeypair`
现场生成新密钥，所以每个构建的签名都不同 —— 每次更新都要先卸载旧版，否则报签名冲突，
而且卸载会清掉本地会话数据。

**改动**：

- 生成一把长期密钥（`CN=DSH Go Patched`，RSA 2048，有效期至 2126-11-18），
  证书 SHA-256 `44:0E:F4:87:38:A7:69:05:30:E5:64:70:AC:D6:A2:88:85:3A:D3:96:3F:82:AE:DA:E9:01:AD:8B:F5:33:21:AE`。
- 存入仓库 Secrets：`DSHGO_KEYSTORE_B64`（base64 的 PKCS#12）、`DSHGO_KEYSTORE_PASS`、
  `DSHGO_KEY_ALIAS`、`DSHGO_KEY_PASS`。
- 工作流新增 `Materialize the release keystore`：从 Secret 还原到 `$RUNNER_TEMP`，
  先用 `keytool -list -alias` 验证能读、并把证书 SHA-256 打进日志，再交给 bundletool。
  缺失任何一个 Secret 都立即失败，不会退化成无签名包。
- 备份一份在手机存储 `Download/DSH-Go/keystore/`，附说明（丢失后无法覆盖升级）。

**升级路径**：`v1.8.2-r6` 及更早的版本各自签名不同，从它们升到 r9 **仍需卸载一次**；
r9 之后的所有版本可以直接覆盖安装。上游正式包与本仓库签名不同，互装也要卸载。

**版本**：`v1.8.2-r9` = `0001 + 0003 + 0004 + 0005 + 0006`（含 root）；
`v1.8.2-r10` = `0001 + 0004 + 0005 + 0006`（无 root）。内容与 r5/r6 相同，只换签名。

> 注：固定签名这件事首次做在 `v1.8.2-r7` / `r8` 上，那两个 Release 已按用户要求删除
> （连同 tag），因此固定签名的第一版对外是 `r9` / `r10`。

## v1.8.2-r5 / r6 — 选择器跨渠道搜索（补丁 0006）

**问题**：折叠（0005）解决了「一眼看到有哪些厂商」，没解决「我知道要 Kimi K3.1 Pro，
怎么最快选到」—— 仍要选渠道 → 找厂商 → 展开 → 在十几张卡里点。

**实现**（`0006-search-models-across-channels.patch`，依赖 `0005`）：

- 选择器顶部加 `SearchCapsule`（复用 `app/lib/ui/common/search_capsule.dart`，
  和会话搜索等页面同一个组件）。
- **跨渠道**搜索：用户记得模型名、未必记得渠道；有搜索词时不看渠道筛选。
- 匹配模型名、id 与渠道名 —— 搜「码道」能把整个渠道的 9 个模型捞出来。
- 归一化：大小写不敏感，忽略空格与连字符，`glm 5.3` 命中 `glm-5.3`。
- 排序：名字/id 开头命中优先 → 包含命中 → 渠道名命中，同档保持目录顺序。
- 搜索结果平铺、不分区不折叠；无命中给「没有匹配「x」的模型」而不是空白。
- 选中后清空搜索词并切到该模型所在渠道（留在搜索结果里会让人以为没生效）。

**版本**：`v1.8.2-r5` = `0001 + 0003 + 0004 + 0005 + 0006`（含 root）；
`v1.8.2-r6` = `0001 + 0004 + 0005 + 0006`（无 root）。
两者都是 240,068,382 字节；SHA-256 分别为
`2adf55d0b5402a47…70cf0a1`（r5）与 `70b959e014bac42e…0116dd7`（r6）。
构建运行 `48932604621`，三个 job 全部成功。

**验证**：用真实清单（5 渠道 / 91 模型）核对搜索：
`kimi` → 7 个、`glm` → 16 个、`glm 5.3` → 10 个、`k3` → 5 个、`码道` → 9 个、
`raccoon` → 10 个、`qwen` → 3 个、`V4` → 19 个、`zzz` → 0 个。
两条补丁链在 1.8.2 上 `--fuzz=0` 全部干净应用、0 个 `.rej`，落地与
`changed-files/model_sheet.dart` 逐字节一致；`l10n_merge.py --check` 通过；
`dart format` 零差异（项目 120 列）。
**未验证**：无 Flutter SDK，`flutter analyze` / `flutter test` 未运行；输入法弹出时的
布局挤压、清空按钮手感需要真机。

## v1.8.2-r3 / r4 — 厂商分区可折叠（补丁 0005）

**问题**：`0004` 分区之后，一个渠道代理十几家厂商时仍然太长。实测数据：`aill` 69 个模型
/ 12 个厂商，两列铺开约 35 行，要滚五屏才看得到目标；而且打开选择器时看不出当前用的是哪个。

**实现**（`0005-collapsible-vendor-sections.patch`，依赖 `0004`，仍只改
`app/lib/ui/chat/model_sheet.dart`）：

- `_VendorSections` 改成 StatefulWidget，持有展开的厂商集合。
- **当前选中模型所在的区默认展开**，其余收起 —— 打开就有卡片，一屏能看到全部厂商名。
- 点标题行展开/收起，箭头用 `AnimatedRotation` 在 `caretDown` 与「朝右」之间转。
- **至少保留一个展开区**：全收起会变成一片空白，看不出这里能点开。
- 收起动画复用上游 `ExpandReveal`（和 todo 清单等折叠处同一套时长与缓动），
  完全收起后子树移出布局，不跑里面的动画。
- 标题行显示模型数，触摸高度 44 dp（对齐渠道胶囊），读屏语义 `expanded` +
  展开/收起提示。
- 文案中英各两条：`viewModelVendorGroup` / `viewModelVendorExpand` /
  `viewModelVendorCollapse`，都在 `view_zh.arb`、`view_en.arb` 里带 `placeholders` 声明。

**换渠道时状态重置**：`_VendorSections` 的 key 是 `ValueKey(shown.id)`，换渠道即换 key，
State 重建，展开集合重新按选中项计算。

**版本**：`v1.8.2-r3` = `0001 + 0003 + 0004 + 0005`（含 root）；
`v1.8.2-r4` = `0001 + 0004 + 0005`（无 root）。`v1.8.2-r1` / `r2` 因少了折叠被取代。

**验证**：两条补丁链在 1.8.2 源码上 `--fuzz=0` 全部干净应用，0 个 `.rej`，落地结果与
`changed-files/model_sheet.dart` 逐字节一致；`l10n_merge.py --check` 通过（85 parts /
9742 keys）；代码符合项目 120 列格式（`dart format` 零差异）。
**未验证**：本机没有 Flutter SDK，`flutter analyze` / `flutter test` 未运行，折叠的
实际手感、动画时长、读屏播报需要真机确认。

## v1.8.2-r1 / r2 — 基线换到上游 1.8.2

- **基线**：`v1.8.1` → `v1.8.2`（源码包 SHA-256
  `117928e71cfabcf87f01ddd2ff68c12f9034643f02eaa8a727ccb97260b5f9a1`，388,022,879 字节）。
- **四个补丁一行未改**：在 1.8.2 源码上逐个 `--fuzz=0` 应用，全部干净落地、无 `.rej`；
  两条链路（`0001+0003+0004`、`0001+0004`）实打后与 `changed-files/` 的 9 个参照件
  逐字节一致。
- **目标文件全部未变**：逐文件比对 1.8.1 ↔ 1.8.2，`close_semantics.dart`、
  `control_close_test.dart`、`PhonePlugin.kt`、`AndroidShellController.kt`、`ShellLink.kt`、
  `ShellProtocol.kt`、`android_shell_*.arb`、`android_shell_channel.dart`、
  `android_shell_page.dart`、`android_shell/*_test.dart`、`support.dart`、`model_sheet.dart`
  以及 `metal_shader.dart` / `voice_beam.dart` **全部逐字节相同**——上游这一版没碰这些文件。
- **工具链未变**：Flutter 3.47.7 / Gradle 9.3.1，`check_runtime_bundle.py` 与 1.8.1 相同，
  运行时包结构（schema 1、5 个文件）不变，提取式构建照旧。
- **版本**：`v1.8.2-r1` = `0001 + 0003 + 0004`（含 root）；`v1.8.2-r2` = `0001 + 0004`（无 root）。
  两者都不含 `0002`（动效掉帧，见 r3 条目）。
- **构建流程加固**：`upstream.env` 的 `UPSTREAM_TARBALL_SHA256` 若仍是 `PLACEHOLDER`，
  工作流会打印实际哈希并以错误退出，不会静默接受未校验的源码包。
- **产物**：见各自 Release 的 `SHA256SUMS`。

## v1.8.1-r5 / r6 — 选择模型按厂商分区（补丁 0004）

**需求**：一个渠道下模型平铺，「码道 CodeArts」里 GLM / 盘古 / DeepSeek / Kimi 混在一起，
找某个厂商要一行行扫。

**实现**（`0004-group-models-by-vendor.patch`，只改 `app/lib/ui/chat/model_sheet.dart`）：

- `session/modelCatalog` 只给 `provider` + 模型名，没有厂商字段，所以从名称前缀识别：
  `deepseek / openpangu / sensenova / minimax / minicpm / hunyuan / hy4 / glm / kimi /
  qwen / step / mimo / spark / gpt / pangu`，长前缀优先（`minicpm` 先于 `mini`）。
  混元两个前缀:`hunyuan-*` 是全名，`hy4*` 是转售站的缩写（`hy4std` / `hy4flash`）。
- 匹配前先剥三样东西：`vendor/model` 路径段、`sn-` 转售前缀（`raccoon/sn-qwen4-max`）、
  `:free` 价格后缀（`glm-5.3-flash:free`）。
- 认不出的归「其它」并排在最后，不猜厂商。
- 只有一个厂商的渠道**不显示分区标题**（寻梦全是 GLM、星驰只有 GPT，加标题只是噪音）。
- 既有行为不变：渠道筛选胶囊、选中态、思考深度选择、卡片两列/单列自适应。

**版本**：`v1.8.1-r5` = `0001 + 0003 + 0004`（含 root）；`v1.8.1-r6` = `0001 + 0004`（无 root）。
`v1.8.1-r3` / `r4` 因此标记为已弃用。

**验证**：用真实清单（5 个渠道 / 91 个模型）全量核对 —— 82 个正确归厂商，9 个归「其它」
且确实是路由别名（`auto`、`group/*`、`speed`、`space-bunny`）或匿名代号（`raccoon-*`）。
分区排序、「其它」垫底、「单一厂商不加标题」在同一 Dart 脚本中断言通过；补丁在 1.8.1 源码上 `--fuzz=0` 干净应用，
与手改结果逐字节一致；两条补丁链（`0001+0003+0004`、`0001+0004`）均无 `.rej`。
**未做**：本机没有 Flutter SDK（下载 ~1GB、实测 35KB/s），`flutter analyze` / `flutter test`
未运行；改为 `dart format` 语法解析 + 逻辑独立验证。

## v1.8.1-r4 — 无 root 版（只含 0001）

- 与 r3 同基线（上游 `v1.8.1`），同样**不含** `0002`：动效与上游一致，120 Hz 满帧。
- **只含 `0001` 断连恢复**：没有 `0003` root 后端，`PhonePlugin` 的 backend 白名单仍是
  `setOf("shizuku", "adb")`，源码里没有 `ShellRootBackend.kt`、没有 `androidShellRoot*` 文案。
- **不需要重跑 l10n**：`0003` 是唯一新增文案的补丁，构建时跳过 `tool/l10n_merge.py`。
- **文件名与 r2 不同**（`dsh-go-1.8.1-arm64-r4-noroot.apk`）：`SHA256SUMS` 按文件名去重，
  沿用 r2 的名字会覆盖旧行而不是新增一条。
- **产物**：Release `v1.8.1-r4`，大小与 SHA-256 见该 Release 的 `SHA256SUMS`。

## v1.8.1-r3 — 去掉 0002 动效节流（真机反馈修复）

**问题**：r1/r2 在高刷新率屏上明显掉帧、不跟手。用户设备 OnePlus PJZ110（120 Hz，
`tier=high`，`refreshRate=max`）实测反馈。

**根因**：`0002` 把材质动画压到 30 fps、语音光晕压到 60 fps：

```dart
static const ambientFrameInterval = Duration(microseconds: 33333);  // 30 fps
static const _paintInterval      = Duration(microseconds: 16667);  // 60 fps
```

这个补丁是给 **1.7.0** 打的 —— 当时上游没有对 `metal_shader.dart` 和
`voice_beam.dart` 做帧率节流。但 **1.8.0 起上游已自带「高刷智能回落」**：无交互时自动
过滤空闲光标与桌宠帧、暂停隐藏 WebView、复用液态玻璃滤镜路径。在有回落机制的新版本上
再叠一层 30/60 fps 硬上限，120 Hz 屏就只能看到被锁低的帧率，表现就是卡顿。

**修复**：r3 移除 `0002`，只保留 `0001`（断连恢复）+ `0003`（root 后端）。
`metal_shader.dart` 与 `voice_beam.dart` 回到上游 1.8.1 原样（已逐字节比对确认）。
`0002` 补丁文件仍留在 `patches/` 供复现 r1/r2。

**连带**：r1（`0001+0002+0003`）与 r2（`0001+0002`）标记为已弃用，不再随 push 重建。

**产物**：`dsh-go-1.8.1-arm64-r3.apk`，Release `v1.8.1-r3`，大小与 SHA-256 见该 Release
的 `SHA256SUMS`。

## v1.8.1-r2 — 无 root 变体（0001 + 0002）

- **与 r1 同一基线**：上游 `v1.8.1`，源码包 SHA-256
  `51bd6cd86b7d3a3db67abc21419f3f70d784f35fa49bade699bad169b5b38b52`。
- **只含 `0001` 断连恢复 + `0002` 动效节流**，不含 `0003` root 后端：Android Shell 仍只有
  Shizuku 与自连 ADB 两条通道，`PhonePlugin` 的 backend 白名单仍是 `setOf("shizuku", "adb")`，
  源码里没有 `ShellRootBackend.kt`，也没有 `androidShellRoot*` 文案。
- **因此不需要重跑 l10n**：`0003` 是唯一新增文案的补丁，构建时跳过 `tool/l10n_merge.py`。
- **为什么单独出一个**：root 后端只是在 KernelSU / Magisk 上省掉 Shizuku；不用 root 的手机
  没必要承担那条代码路径和额外的一次 `su` 授权弹窗。
- **产物**：`dsh-go-1.8.1-arm64-noroot.apk`，Release `v1.8.1-r2`，大小与 SHA-256 见该
  Release 的 `SHA256SUMS`（`SHA256SUMS` 由工作流合并回写，两个包各占一行）。

## v1.8.1-r1 — 基线换到上游 1.8.1

- **基线**：`v1.7.0` → `v1.8.1`（源码包 SHA-256
  `51bd6cd86b7d3a3db67abc21419f3f70d784f35fa49bade699bad169b5b38b52`）。
- **三个补丁一行未改**：在 1.8.1 源码上以 `--fuzz=0` 逐个应用，全部干净落地、无 `.rej`；
  落地结果与 `changed-files/` 11 个参照件逐字节一致。
- **上游仍未修断连问题**：1.8.1 的 `close_semantics.dart` 与 1.7.0 逐字节相同，
  `relay_transport.dart` 也一字未动（971 行 vs 971 行），`0001` 仍然必要。
- **动效节流仍然有效**：1.8.0 的高刷智能回落没有改到 `metal_shader.dart` 与
  `voice_beam.dart`；但阈值需要在 1.8.1 真机上按 [docs/PERFORMANCE.md](docs/PERFORMANCE.md) 重测。
- **root 后端与上游新功能并存**：`0003` 的 12 个目标文件里只有 `PhonePlugin.kt` 被上游改过
  （新增 `skills.previewImport` / `skills.importMarkdown` 两项白名单），补丁 hunk 不在该行，
  新能力完整保留。
- **验证**：`scripts/verify-patch.sh` 用真 Dart SDK 3.14.3 在 ARM64 上跑隔离包，
  三条用例全绿；负向对照把 `retryable` 退回旧白名单后第 3 条立即失败。
- **构建**：运行环境包仍从官方 1.8.1 APK 提取，`check_runtime_bundle.py arm64` 通过
  （schema 1，5 个文件）；Flutter 3.47.7 / JDK 17 / Gradle 9.3.1 / AGP 9.1.0 与 1.7.0 一致。
- **构建期踩到并修掉的坑**：`bcpkix-jdk15to18:1.81` 依赖 `bcutil-jdk15to18:[1.81,1.82)` 这种
  动态版本，Gradle 会向每个仓库（含 Maven Central）查 `maven-metadata.xml`；共享 runner IP
  被 Central 判 429，且 Gradle 不重试 metadata 失败，构建直接挂（连续 3 次）。工作流现在用
  init script 把 BouncyCastle 钉到 1.81，并把 Central 从 `org.bouncycastle` 的解析路径排除，
  由阿里云镜像供包。
- **产物**：`dsh-go-1.8.1-arm64-root.apk`，239,411,551 字节，SHA-256
  `085f0868d001553d277e64bc7e15dafb2bde8f0993cf6142a0876c0d895de420`，
  Release `v1.8.1-r1`，构建运行 `48478888107`。
- **安装**：签名仍为新生成的 Android debug key，与 v1.7.0-r1/r2/r3 及上游正式包都不同，
  安装前需卸载旧版。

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
