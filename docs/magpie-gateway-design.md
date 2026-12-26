# 0023 · magpie 中转网关原生内置设计

把 yetone/magpie（MIT，Go 静态二进制）作为内置中转网关集成进 dsh-go：
多供应商账号池 → OpenAI/Anthropic/Gemini 兼容接口 → dsh-go 渠道直接调用。
不是插件：二进制进 rootfs，管理页是 Dart 原生设置页，生命周期归引擎桥。

## 实测结论（2026-12-26，本机 proot）

- `magpie-cli-linux-arm64` v0.1.7708，120 MB，proot 直接运行，RSS ≈ 84 MB
- 网关端口由 `MAGPIE_ADDR=127.0.0.1:<port>` 固定；`--addr` 是管理 Web 的端口
- 管理认证：`?k=<MAGPIE_WEB_KEY>` 换 `Cookie: magpie_web_<port>=<key>`，直接带该 Cookie 即可通过
- 管理 REST API 共 407 条路由，`GET /api/providers`（供应商+预设目录）、`POST /api/keys/{add,remove,replace,balance,on}`、`POST /api/provider/{action}`、`GET/POST /api/caller-keys*`、`GET /api/usage*`、`POST /api/gateway/{pause,restart}`
- 数据目录：`XDG_CONFIG_HOME` 可重定向 → 放 `$DSH_HOME/dsh-app/magpie/home`（rootfs 重解压不丢）

## 架构

### 1. 进程与生命周期（bridge `lib/magpie.js`）

- 引擎启动后按配置懒启动（默认 **关闭**，首次在设置页开启）：
  `spawn('/opt/magpie/magpie', ['web','--addr',`127.0.0.1:${webPort}`,'--gateway','--no-open'])`
  env：`MAGPIE_ADDR=127.0.0.1:${gwPort}`、`MAGPIE_WEB_KEY=<key>`、`XDG_CONFIG_HOME=$DSH_HOME/dsh-app/magpie/home`
- 引擎 dispose → SIGTERM（3 s 后 SIGKILL 兜底）；崩溃不自动重拉，状态里报 exited，设置页可手动重启
- 默认端口 web 8318 / 网关 8321，可在设置页改（1024–65535，防占用：启动失败报 EADDRINUSE 人话）
- webKey 持久化在配置文件，重装不换

### 2. 配置（`$DSH_HOME/dsh-app/magpie/config.v1.json`）

```json
{ "v": 1, "enabled": false, "webPort": 8318, "gatewayPort": 8321, "webKey": "<40hex>" }
```

原子写（tmp+rename），损坏回默认。

### 3. 桥接路由（`/dsh-go/v1/magpie/*`）

| 路由 | 方法 | 作用 |
|---|---|---|
| `/status` | GET | `{running,pid,startedAt,exitCode,enabled,webPort,gatewayPort,rssKb}` |
| `/start` | POST | 按配置启动，返回 status |
| `/stop` | POST | SIGTERM |
| `/config` | GET/POST | 读/写配置（enabled/ports）；POST 后若在运行则重启生效 |
| `/key` | GET | 返回 webKey（App 用来拼管理 Cookie） |

注册点：`index.js` 路由链 `path.startsWith(PREFIX/v1/magpie)`；`package.json` files 加 `lib/magpie.js`；`inject-plugins.py` 的 `BRIDGE_ENTRY_FILES` 加同名。

### 4. Dart 管理页（完整原生版）

`SettingsPageId.magpieGateway` → `MagpieGatewayPage`（设置 › 引擎组，含搜索词）。

- **状态卡**：运行/停止、网关与管理地址、内存、开关（写入 config.enabled 并 start/stop）
- **供应商**：`GET /api/providers`（providers + presets 目录）→ 列表（名称/协议/模型数/状态）；添加 = 选 preset + 贴 key → `POST /api/keys/add`；删除 `POST /api/providers/delete`；余额 `POST /api/keys/balance`
- **调用密钥**：`GET /api/caller-keys`、`POST /api/caller-keys/{action}`；列表显示与复制
- **用量**：`GET /api/usage/recap` 摘要卡片（今日/本周请求数与花费，有数据才显示）
- **接入对话**：一键创建/更新内置渠道「Magpie 网关」→ `ModelChannelActions.save(name, {openai: http://127.0.0.1:gwPort/v1}, models←GET /v1/models, key←caller-key)`；模型列表空时提示先加供应商
- **HTTP**：dart:io HttpClient，每次请求带 `Cookie: magpie_web_<webPort>=<webKey>`；仅本机引擎可达（远程引擎显示不支持说明）
- l10n：`magpie_*.arb` 六语言 + `search` 六语言关键词；测试对齐 audit 页三件套

### 5. rootfs 注入与 CI

- `inject-plugins.py`：新增 magpie 二进制注入 `opt/magpie/magpie`（0755，来自 `--magpie-bin <file>`），sha256 记入 manifest `magpieSha256`；`PATCH_SUFFIX = -r33`
- CI：下载 `magpie-cli-linux-arm64@v0.1.7708`（pinned sha256，写入 repo env），注入 rootfs；APK 体积 +≈45–55 MB（root/noroot 双包都带）
- magpie 二进制不进 git（体积），只进 Release 资产与 CI 下载

### 6. 边界（v1 明确不做）

- 远程引擎（SSH / DSH Remote）不可达 127.0.0.1：状态页显示说明，不做代理转发
- 酒馆/DS Bot 渠道：同渠道体系自动可见，不单独做
- magpie 自动更新：固定版本随 APK，升级随 dsh-go 发版
