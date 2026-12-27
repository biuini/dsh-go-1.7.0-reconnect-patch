# 上下文自动压缩

把会话历史里较早的消息交给摘要模型压成一条 checkpoint 消息，最近的原始对话保持不变，
从而在长对话里持续腾出上下文窗口。引擎实现是覆盖版
`runtime/context-compaction/index.js`（替换 `@deepseek-ai/dsh-compaction-basic` 的
`lib/index.js`），复用 DSH 的 Session、TokenMeter、LLM 与 compaction 数据结构，
不改变现有会话事件格式。

## 触发方式

- **自动**：每个 agent step 前按 token 压力检查，超过阈值就压缩；模型切换前也会检查。
- **手动**：在对话里输入已有的 `/compact` 命令（`@deepseek-ai/dsh-command-compact`）。
  空闲会话才允许压缩。
- **溢出恢复**：provider 报 context-overflow 时仍走原有的溢出恢复压缩，不受阈值限制。

## 配置文件

位置：`$DSH_HOME/dsh-app/context-compaction.json`（`DSH_HOME` 默认 `~/.dsh`）。
首次运行会自动写入一份带默认值的文件；解析失败时回退到默认值，并把
`config-error` 记进日志。`DSH_GO_COMPACTION_CONFIG` 可临时覆盖文件路径（测试/高级用）。

字段与默认值：

| 字段 | 默认值 | 含义 |
|---|---|---|
| `enabled` | `true` | 是否启用自动压缩；关闭后仍可手动 `/compact` |
| `thresholdRatio` | `0.8` | 触发阈值占模型 `contextWindow` 的比例 |
| `thresholdTokens` | `0` | 绝对 token 阈值；大于 0 时与窗口比例阈值取更小者，0 表示不启用 |
| `headroomTokens` | `65536` | 阈值计算前预留的余量（与原引擎一致） |
| `retainTurns` | `6` | 保留最近 N 个用户轮次的原文；`0` 表示不按轮次保留 |
| `retainRatio` | `0.16` | 按 token 保留尾部时占消息预算的比例（与 `retainTokens` 互斥） |
| `retainTokens` | 未设置 | 按 token 保留尾部的绝对预算；设置后覆盖 `retainRatio` |
| `maxContextTokens` | `0` | 压缩后的上下文上限；压缩后预计 token 数超过它就拒绝提交并记日志；0 表示不限制 |
| `summaryMaxTokens` | `8192` | 摘要调用的最大输出 token（引擎的 `maxTokens`） |
| `summaryProvider` | `""` | 摘要模型 provider；留空沿用最近一次请求的路由 |
| `summaryModel` | `""` | 摘要模型 model；与 `summaryProvider` 成对配置 |
| `logPath` | `$DSH_HOME/dsh-app/compaction.log` | 压缩结果 JSONL 日志路径 |
| `summaryMustKeep` | 见下 | 摘要必须保留的信息条目数组，会追加到摘要指令中 |
| `compactionRetries` | `1` | 自动压缩失败后重试次数 |
| `maxOverflowRetries` | `1` | 上下文溢出后的恢复重试次数 |

保留规则同时生效：`retainTurns` 决定至少保留最近几个用户轮次，`retainRatio`/`retainTokens`
决定至少保留尾部多少 token，两者取保留更多的那个范围。

摘要指令固定要求保留：用户目标与约束、已经确认的关键参数与结论、尚未完成的待办事项；
默认 `summaryMustKeep` 另外要求保留：

```json
[
  "用户目标与约束",
  "已经确认的关键参数与结论",
  "尚未完成的待办事项",
  "关键文件路径、符号名、命令与错误信息",
  "用户明确要求的输出格式与风格"
]
```

## 压缩结果与日志

- 成功：较早消息被一条 `user/message`（`source.kind = "compact-checkpoint"`）替换，
  事件序列为 `compaction/start` → `compaction/summary` → `compaction/end`。
- 失败（摘要调用报错、摘要不更小、超过 `maxContextTokens`、面板检测到历史变化等）：
  不替换原消息，`compaction/end` 带 `error`；自动流程继续下一轮对话，手动流程报错。
- 每次自动/手动压缩都会向 `logPath` 追加一行 JSON，`event` 为 `compacted` 或 `failed`，
  字段包括 `time`、`trigger`（`pressure` / `model-switch` / `context-overflow` / `manual`）、
  `sessionId`、`shadowedNodes`、`shadowedTokens`、`shadowedRange`，失败时带 `error`。
  日志超过 1 MB 轮转为 `compaction.log.1`。

## 验证

测试在 `runtime/tests/context-compaction.test.mjs`，需要一套已带本引擎覆盖的
DSH 0.3 runtime（或用打过补丁的 rootfs 对应的 `node_modules` 前缀）：

```bash
DSH_PREFIX=/path/to/patched-dsh-prefix node --test runtime/tests/context-compaction.test.mjs
```

覆盖场景：未达阈值不压缩；超过阈值自动压缩并保留最近轮次原文；摘要指令带必须保留项；
再次超过阈值时二次压缩并替换旧 checkpoint；`maxContextTokens` 超限拒绝；摘要失败保留原文并写
`failed` 日志；`/compact` 同源的手动入口成功并写日志；配置文件驱动阈值与额外保留项；
默认配置自动生成；非法 JSON 回退默认值并写 `config-error`。
