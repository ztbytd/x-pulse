# X-Pulse

X 热门洞察与内容发布工作台。当前 MVP 已实现从热点发现、专题监控、收藏与草稿，到图文发布、定时排期、费用账本和凭据管理的完整流程。

支持真实内容读取、OAuth 2.0 授权和发布。自动化测试在隔离的 Mock 环境运行，避免向真实账号发帖。

## 功能

| 页面 | 已实现功能 |
| --- | --- |
| 热门榜单 `/hot` | 趋势词、Top 10/20、语言与时间筛选、多维排序、缓存与历史状态、复制、收藏、灵感创作 |
| 关键词雷达 `/search` | 关键词与高级语法查询、专题创建/编辑/删除、启停、巡检周期、最近巡检时间 |
| 发帖工作台 `/compose` | 加权字数、最多四张图片、排序与 ALT、效果预览、草稿、立即发布、定时发布、取消排期和结果记录 |
| 自动发帖 `/automation` | X 热帖或网页取材、AI 候选稿、正文与来源媒体预览、确认后排期、固定与随机时间、内容过滤 |
| 费用与配额 `/billing` | UTC 月度账本、预算硬上限、在途预留、缓存命中率、每日费用和调用审计 |
| 系统设置 `/settings` | 缓存与地区偏好、服务凭据加密保存/替换/清除、掩码状态和计费可控的连接测试 |

管理员登录使用 bcrypt 密码哈希与 HttpOnly Cookie 会话。浏览器通过 Next.js 同源代理访问 API，服务密钥不会发送到浏览器。

## 本地开发

环境：Node.js 24 LTS（最低 22.13）、pnpm 11.25.0。

```sh
pnpm install --frozen-lockfile
pnpm db:generate
pnpm dev
```

打开 [http://localhost:3000](http://localhost:3000)。未设置管理员配置的本机开发环境使用账号 `admin`、密码 `xpulse-demo`；页面不展示默认凭据。启动器同时运行 Web 和 API，默认端口分别为 `3000`、`4000`。

默认 `STORAGE_MODE=memory`，API 进程内的调度器可以演示排期和专题巡检。收藏、草稿、账本、排期及保存的凭据在重启后清空。图片文件保存在 `UPLOAD_DIR`，默认是仓库下的 `uploads/`。

复制 `.env.example` 为仓库根目录 `.env` 可修改配置。进程环境变量优先于 `.env`；`WEB_PORT`、`PORT` 可调整本地端口。

## PostgreSQL、Redis 与 Worker

持久化开发需要 Docker Compose。

```sh
pnpm infra:up
pnpm db:migrate
```

将 `.env` 中的 `STORAGE_MODE` 改为 `persistent`，再运行：

```sh
pnpm dev
```

启动器会同时运行 Web、API 和独立 Worker。PostgreSQL、Redis 默认仅绑定本机 `15432`、`16379` 端口。定时任务状态保存在 PostgreSQL，BullMQ 队列保存在 Redis；Worker 执行到期发布、专题巡检与队列恢复。

也可以分别运行服务：

```sh
pnpm dev:api
pnpm dev:web
```

独立启动 Worker 前先构建：

```sh
pnpm build:api
pnpm worker
```

API 与 Worker 必须使用相同的数据库、Redis、`UPLOAD_DIR`、`MASTER_KEY` 和运行模式。运行 `pnpm infra:down` 停止本地基础服务并保留数据卷。

## 图片、排期与发布结果

- 每条帖子最多四张不同图片，支持 JPG、PNG、WEBP；单张不超过 5 MiB、4000 万像素。服务端检查文件内容、声明类型并实际解码，随后保留原始文件。
- 编辑器支持拖放、排序、ALT 替代文本和纯图片帖子。图片先保存为内部媒体标识，发布时才上传到 X；客户端不能直接提交外部 X 媒体 ID。
- 草稿、发布任务和未取消的排期引用图片时，图片不能删除。排期保存图片版本，ALT 变化后需重新确认，避免静默发送修改后的内容。
- 定时输入使用浏览器当前时区，并以含时区的时间提交；界面显示时区。仅待发送或阻塞中的排期可以取消。
- 每次发布与排期都有持久化幂等标识。相同请求重试返回原记录；修改正文、媒体顺序、ALT 版本或排期时间会形成新请求。
- `uncertain` 表示结果未确认，`partial` 表示主帖已发送而回复待核对。这两类任务不会自动重发主帖，需先核对 X 账号记录。

含 URL 的主帖与回复分别计费。“链接放入首条回复”按整个组合估算费用，不标注为省费。

## 管理员登录与凭据

本地 Mock 演示账号只在监听本机、未配置管理员登录时启用。使用自己的登录配置时，运行：

```sh
pnpm auth:hash
```

命令从终端隐藏读取密码，输出 bcrypt 哈希。将哈希保存至 `ADMIN_PASSWORD_HASH`，并配置 `ADMIN_USERNAME` 和至少 32 字符的 `SESSION_SECRET`。

通过设置页保存 API 凭据需要 `MASTER_KEY`：64 位十六进制字符串，对应 32 个随机字节。各凭据字段使用 AES-256-GCM 加密保存；页面只返回配置状态及尾部四位。持久化模式将加密记录写入 PostgreSQL。

凭据可由环境变量提供，也可在设置页保存完整新值。清除操作会禁用对应服务，包括其环境变量回退；重新保存完整凭据后恢复。请将主密钥与数据库一并纳入备份安排；更换主密钥后，原加密记录需要原密钥或重新录入。

新建 X 应用通过 OAuth 2.0 授权。设置 `X_OAUTH2_REDIRECT_URI` 后，在设置页保存 Client ID / Client Secret，再连接 X 账号；服务端自动管理用户令牌续期。具体字段和当前部署的回调地址见 [OAuth 2.0 配置](docs/x-oauth2.md)。旧应用的 OAuth 1.0a 配置保留兼容。

真实模式需要：

1. `MOCK_MODE=false`、`STORAGE_MODE=persistent`。
2. `ADMIN_TOKEN`、管理员登录配置、`COOKIE_SECURE=true`，以及明确的 HTTPS `ALLOWED_WEB_ORIGINS`。
3. 读取与发布凭据，以及 `.env.example` 中的明确费率；图片上传和 ALT 可配置为供应商确认的零费率。
4. 点击连接测试前，配置 `READ_CONNECTION_COST_MICROS` / `X_CONNECTION_COST_MICROS`。连接测试也经过预算预留，仅真实服务环境启用。

仅在本机运行真实服务时，可显式设置 `LOCAL_LIVE_HTTP=true`、`COOKIE_SECURE=false`，保留已有 HTTP OAuth 回调。此配置要求 API 只监听 loopback，所有 `ALLOWED_WEB_ORIGINS` 均为明确的 loopback 来源；管理员密码、会话密钥、持久化账本及费率仍必须完整配置。公网部署继续使用 HTTPS 和 Secure Cookie。

设置页对已保存凭据显示脱敏占位，空输入不覆盖原值。只有完整的新凭据才能提交替换。发帖工作台的记录预览读取已保存的发布任务；查看历史不会覆盖编辑器或重新发送，空编辑器默认预览最近已确认的真实帖子。

## 自动发帖

新计划默认暂停，执行方式默认“确认后排期”。填写关键词、提示词和每天篇数，可选择固定时刻、固定间隔或随机时间窗口。选中日期点击“生成候选稿”，暂停计划也可以提前取材、生成并保存候选内容；“生成当日排期”只安排时间，“试运行”只查看生成效果。

系统设置统一使用 OpenAI 兼容模型接口。计划开启“筛选 X 热帖生成”时，按近 24 小时或近 7 天、最低点赞和最低浏览筛选来源，默认分别为 100 赞和 1000 浏览。此模式需要 AI 模型和 TwitterAPI.io 读取 Key，无需配置网页检索 Key；关闭开关后使用系统设置中的网络检索服务。实际发布仍需连接 X 账号。

候选稿支持预览全文、来源图片和带播放控件的视频。可编辑正文，将发送时间调整到计划时区同一天的未来时刻，再点击“确认加入待发送”；确认后的内容进入发帖工作台正常排期。来源媒体仅用于参考预览，不会自动上传为自己帖子的附件。

暂停或归档自动发帖计划不会撤销已经确认的待发送排期；需要停止这些排期时，在发帖工作台取消。原有“自动发布”和“仅生成草稿”方式继续保留。模型、检索和 X 发布共用现有总预算。配置、检查流程与运行规则见[自动发帖说明](docs/automation.md)。

## 预算与数据范围

内部使用整数微美元（1 USD = 1,000,000 微美元）。调用前原子预留整个发布组合所需额度，失败时释放确定未尝试的后续步骤；已发出的请求即使超时、返回 429 或结果未知，也保留可能发生的估算费用。

预算达到 70% 后，专题巡检的基础间隔加倍；达到上限后停止新增收费调用，查询使用缓存或最近快照，排期等待预算恢复。Mock 与真实模式的缓存、收藏、草稿、发布记录、专题、排期、队列及浏览器暂存空间分开。

热门榜单是单页搜索候选集的本地排序，每页最多 20 个候选，筛选后可能不足 Top 10/20。真实热门搜索目前使用全球范围，地区设置用于趋势词。账本使用 UTC 月份，本地估算需要与供应商账单核对。

## 构建、测试与部署

```sh
pnpm build
pnpm start
```

`pnpm start` 启动构建后的 Web 和 API；持久化模式同时启动 Worker。

```sh
pnpm typecheck
pnpm test
pnpm test:integration
pnpm smoke
pnpm test:e2e
```

验证环境、具体检查项和最新结果见[测试记录](docs/testing.md)。Docker 生产启动、HTTPS、共享媒体卷和备份步骤见[部署说明](docs/deployment.md)。

## 目录

- `apps/web`：Next.js 工作台页面、自动发帖、系统设置、登录和同源代理
- `apps/api`：Fastify API、会话、媒体与凭据路由、服务和 Worker 入口
- `packages/core`：预算、榜单、发布、媒体与凭据领域服务
- `packages/gateway`：第三方读取、X 官方写入和动态凭据适配
- `packages/database`：Prisma 模型、迁移、PostgreSQL 仓储和 Redis 缓存
- `packages/scheduler`：排期、专题巡检、BullMQ 与内存调度器
- `scripts`：开发启动、密码哈希和 HTTP 冒烟验证

设计依据与运行边界见[实施说明](docs/implementation.md)。[原始方案](docs/x-pulse-plan.md)保留为需求参考，实际行为以代码和现行文档为准。仓库尚未指定开源许可证。
