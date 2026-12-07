# X-Pulse

**可自托管的 X 内容发现、研究与发布工作台。**

搜索和收藏帖子、预览与编辑图文、定时发布，并根据网页或 X 来源生成候选稿。所有收费调用共用费用账本，在请求前预留估算费用。

[English](../README.md) · [部署说明](deployment.zh-CN.md) · [自动发帖](automation.zh-CN.md) · [参与开发](../CONTRIBUTING.md) · [安全问题](../SECURITY.md)

## 功能

| 页面 | 功能 |
| --- | --- |
| **热门榜单** `/hot` | 按语言、时间和互动量筛选候选帖，排序、复制、收藏，并带入创作。 |
| **关键词雷达** `/search` | 关键词与高级语法搜索，专题创建、编辑、启停及定期巡检。 |
| **发帖工作台** `/compose` | 加权字数、实时预览、草稿、最多四张图片与 ALT、立即发布和定时发布。 |
| **自动发帖** `/automation` | 网页或 X 取材、AI 候选稿与检查、确认后加入待发送；支持固定时刻、间隔、随机时段和内容过滤。 |
| **费用与配额** `/billing` | UTC 月度预算、调用预留与结算、待核对费用、缓存统计和审计账本。 |
| **系统设置** `/settings` | 凭据加密保存、X OAuth 2.0、OpenAI 兼容模型接口、检索服务和缓存偏好。 |

界面支持**简体中文、English、日本語、한국어、Español**。界面语言与 AI 内容输出语言分别设置。

当前一个实例面向**一名管理员和一个当前连接的 X 账号**。

## 快速开始

推荐 **Node.js 24 LTS**，最低 **22.13**；包管理器为 **pnpm 11.25.0**。只有使用仓库提供的 PostgreSQL/Redis 编排时才需要 Docker。

```sh
git clone https://github.com/ztbytd/x-pulse.git
cd x-pulse
pnpm install --frozen-lockfile
pnpm db:generate
pnpm dev
```

打开 [http://localhost:3000](http://localhost:3000)。默认本机测试环境使用账号 **`admin`**、密码 **`xpulse-demo`**，不调用上游服务。启动器运行 Web 和 API，默认端口分别为 `3000`、`4000`。

需要调整配置时，将仓库根目录的 [`.env.example`](../.env.example) 复制为 `.env`。启动器自动加载该文件，已有进程环境变量优先。可通过 `WEB_PORT` 和 `PORT` 修改端口。

默认 `STORAGE_MODE=memory`，业务记录与保存的凭据位于 API 内存，重启后清空。图片文件单独保存在 `UPLOAD_DIR`，默认目录为 `uploads/`。

## 持久化本地运行

复制 `.env.example` 为 `.env`，将 `STORAGE_MODE` 改为 `persistent`，执行：

```sh
pnpm infra:up
pnpm db:migrate
pnpm dev
```

PostgreSQL、Redis 默认只绑定本机 `15432`、`16379` 端口。启动器同时运行 Web、API 和独立 Worker。Worker 处理到期排期、专题巡检和队列恢复。

API 与 Worker 必须共用数据库、Redis、`UPLOAD_DIR`、`MASTER_KEY` 和运行模式。`pnpm infra:down` 停止本地基础服务并保留数据卷。

## 接入真实服务

真实调用需要持久化存储、完整管理员配置、明确费率，以及服务器到上游服务的网络连接。

1. 运行 `pnpm auth:hash` 生成密码哈希，配置 `ADMIN_USERNAME`、`ADMIN_PASSWORD_HASH`、`SESSION_SECRET` 和 `ADMIN_TOKEN`。
2. 将 `MASTER_KEY` 设置为随机的 **64 位十六进制字符串**，用于凭据加密。主密钥应与数据库分开安全备份。
3. 公网部署使用 HTTPS、`COOKIE_SECURE=true` 和明确的 `ALLOWED_WEB_ORIGINS`。仅监听本机的 HTTP 环境可显式设置 `LOCAL_LIVE_HTTP=true`，配置要求见[部署说明](deployment.zh-CN.md)。
4. 填写 `.env` 中所有必需的调用费用估算，设置 `MOCK_MODE=false`、`STORAGE_MODE=persistent`。
5. 在系统设置保存 **TwitterAPI.io** 读取 Key，并通过 **OAuth 2.0** 连接 X 账号，见 [X OAuth 配置](x-oauth2.zh-CN.md)。旧应用的 OAuth 1.0a 凭据保留兼容。
6. 使用 AI 时，填写 **OpenAI 兼容**的模型地址、Key 和模型名。网页取材支持 **DeepSeek Search、Tavily、Exa、Brave**；X 热帖取材使用读取 Key，无需网页检索服务。

只需为实际使用的流程配置相应凭据。缺少凭据时，对应操作会被阻止。连接测试、生成测试会请求上游服务，可能产生费用，使用前应配置费用估算。

服务端使用 AES-256-GCM 加密保存凭据，浏览器只接收脱敏状态。输入框留空保存时保留原值；清除凭据会禁用对应服务，也会禁用环境变量回退。

## 发布与自动计划

- 编辑器支持 **JPG、PNG、WEBP**，每条最多四张图片，单张不超过 **5 MiB、4000 万像素**。服务端校验文件内容并解码，保留 ALT 与图片顺序。
- 新计划默认暂停，执行方式默认**确认后排期**。生成候选稿后可检查来源、修改正文与时间，再确认加入工作台待发送。也支持自动发布和仅生成草稿。
- 取材时可以预览来源图片和视频。这些媒体用于参考，不会自动成为自己帖子的附件。
- 已确认的普通发布排期独立运行。暂停或归档计划会停止其后续自动任务；已确认排期需在工作台单独取消。
- 发布使用持久化幂等标识。`uncertain` 表示结果待核对，`partial` 表示主帖已发出而回复待核对；这两类结果不会自动重发主帖。

时间安排、过滤、复核和重试规则见[自动发帖说明](automation.zh-CN.md)。

## 范围与费用

热门榜单是对**单页最多 20 个搜索候选进行本地排序**，不代表 X 的完整全球热榜。结果取决于读取服务、查询与筛选条件。

当前发布支持文本和图片；来源视频可查看，尚未实现视频上传或 AI 媒体生成。AI 接收来源文字与媒体元数据，不读取图片或视频画面。自动复核使用当前配置的模型，保留来源链接供人工核对。

账本使用整数微美元（**1 美元 = 1,000,000 微美元**），请求前预留估算费用，结果未知时保留可能产生的费用。费率由本地配置，需与供应商账单核对。链接放在主帖或首条回复时，分别按完整调用组合估算。

当前不提供自动点赞、关注、评论、私信，也没有多租户管理或发布效果分析闭环。

## 构建与验证

```sh
pnpm build
pnpm start
```

`pnpm start` 启动构建后的 Web 与 API，持久化模式同时启动 Worker。

```sh
pnpm typecheck
pnpm test
pnpm test:integration
pnpm smoke
pnpm test:e2e
```

集成测试需要 PostgreSQL、Redis。浏览器测试使用生产构建；Windows 优先使用已安装的 Chrome，其他环境可运行 `pnpm exec playwright install --with-deps chromium` 安装浏览器。测试使用隔离数据和上游测试替身，准备步骤与已有验证结果见[测试记录](testing.zh-CN.md)。

单独的 `pnpm test:subpath` 测试需要以 `NEXT_PUBLIC_BASE_PATH=/x-pulse` 构建 Web。PowerShell 先运行 `$env:NEXT_PUBLIC_BASE_PATH='/x-pulse'` 再执行 `pnpm build:web`；POSIX Shell 可执行 `NEXT_PUBLIC_BASE_PATH=/x-pulse pnpm build:web`。恢复根路径测试前，移除该变量并重新构建。

生产 Compose 包含 Web、API、Worker、PostgreSQL、Redis、Nginx HTTPS 和备份服务。详见[部署说明](deployment.zh-CN.md)及 [Caddy 共享主机示例](aliyun-deployment.zh-CN.md)。子路径部署需要设置 `NEXT_PUBLIC_BASE_PATH` 后重新构建，并匹配 Cookie 和 OAuth 路径。

## 文档

| 指南 | 简体中文 | English |
| --- | --- | --- |
| Docker 部署 | [阅读](deployment.zh-CN.md) | [Read](deployment.md) |
| 原生 / systemd 部署 | [阅读](../deploy/native/README.zh-CN.md) | [Read](../deploy/native/README.md) |
| 共用 Caddy 主机 | [阅读](aliyun-deployment.zh-CN.md) | [Read](aliyun-deployment.md) |
| 自动发帖 | [阅读](automation.zh-CN.md) | [Read](automation.md) |
| X OAuth 2.0 | [阅读](x-oauth2.zh-CN.md) | [Read](x-oauth2.md) |
| 测试 | [阅读](testing.zh-CN.md) | [Read](testing.md) |
| 实施说明 | [阅读](implementation.zh-CN.md) | [Read](implementation.md) |
| 国际化 | [阅读](i18n.zh-CN.md) | [Read](i18n.md) |
| 原始设计（历史） | [阅读](x-pulse-plan.zh-CN.md) | [Read](x-pulse-plan.md) |

## 目录

| 路径 | 职责 |
| --- | --- |
| `apps/web` | Next.js 界面、登录与同源 API 代理 |
| `apps/api` | Fastify API、会话、设置、媒体与 Worker 入口 |
| `packages/core` | 预算、发布、内容发现、媒体与凭据服务 |
| `packages/gateway` | 读取服务、X 发布、AI 与检索适配 |
| `packages/database` | Prisma 模型与迁移、PostgreSQL 仓储、Redis 缓存 |
| `packages/scheduler` | 定时发布、专题巡检、BullMQ 与内存队列 |
| `scripts`、`deploy`、`e2e` | 本地工具、部署配置和浏览器验证 |

另见[实施说明](implementation.zh-CN.md)、[国际化说明](i18n.zh-CN.md)和[原始设计](x-pulse-plan.zh-CN.md)。原始设计保留初始需求，实际行为以当前代码与现行说明为准。

## 许可证

[MIT](../LICENSE)。依赖与素材信息见[第三方声明](../THIRD_PARTY_NOTICES.md)。X 与其他服务名称属于各自权利人；上游 API 与内容仍适用其服务条款和使用权限。
