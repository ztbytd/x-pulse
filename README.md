# X-Pulse

X 热门洞察与内容发布平台。

当前提供第一阶段的后端基础闭环：热门候选集、关键词搜索、趋势、缓存、预算账本、幂等文本发布和 PostgreSQL/Redis 持久化。默认使用合成 Mock 数据，上游 API 花费为零。

## 本地启动

环境：Node.js 24 LTS（最低 22.13）、pnpm 11.25.0；持久化模式还需要 Docker Compose。

```sh
pnpm install --frozen-lockfile
pnpm db:generate
pnpm dev
```

API 默认监听 `http://127.0.0.1:4000`，`GET /health` 是进程存活检查。开发服务器通过 `development` 导出加载工作区源码。构建后的 JavaScript 可直接运行：

```sh
pnpm build
pnpm start
```

可复制 `.env.example` 为仓库根目录 `.env` 调整配置。默认 `MOCK_MODE=true`、`STORAGE_MODE=memory`，无需数据库和 API 密钥，重启后清空内存数据。

## 持久化模式

```sh
pnpm infra:up
pnpm db:generate
pnpm db:migrate
```

将 `.env` 中的 `STORAGE_MODE` 改为 `persistent` 后启动 API。PostgreSQL、Redis 分别绑定本机 `15432`、`16379` 端口。迁移命令与 API 均读取根目录 `.env`，进程环境变量优先。运行 `pnpm infra:down` 停止容器并保留数据卷。示例数据库密码用于本地开发。

## 当前 API

| 路由 | 行为 |
| --- | --- |
| `GET /api/v1/hot/posts` | 候选集过滤、热度/点赞/转发/浏览排序，Top 10/20 |
| `GET /api/v1/hot/trends` | 指定 WOEID 的趋势，缓存 30 分钟 |
| `GET /api/v1/search/posts` | 关键词搜索，保留高级搜索语法 |
| `GET/POST /api/v1/keywords` | 读取、保存监控词，尚未开启定时巡检 |
| `DELETE /api/v1/keywords/:id` | 删除监控词 |
| `POST /api/v1/posts/publish` | 立即文本发布、外链确认和拆分回复 |
| `GET /api/v1/posts/tasks` | 当前 Mock/真实模式各自的发布记录 |
| `GET /api/v1/billing/summary` | 月预算、预留、水位、缓存命中率、每日费用 |
| `GET /api/v1/billing/usage` | 月度调用账本 |

设置 `ADMIN_TOKEN` 后，所有 `/api/` 请求需带 `Authorization: Bearer <token>`。非本机监听或真实模式必须配置至少 32 字符的 token。

```sh
curl "http://127.0.0.1:4000/api/v1/hot/posts?limit=10&minLikes=100"
curl "http://127.0.0.1:4000/api/v1/search/posts?q=AI%20Agent&limit=20"
curl "http://127.0.0.1:4000/api/v1/billing/summary"
```

榜单参数：`limit=10|20`、`lang`、`minLikes`、`sortBy=score|likes|views|retweets`、`windowHours=24|168`、`excludeReplies=true|false`、`excludeRetweets=true|false`、`woeid`、`forceRefresh=true|false`；搜索接口额外要求 `q`。月度接口接受 `month=YYYY-MM`，按 UTC 月份记账。相同条件默认缓存 15 分钟，每客户端每分钟最多强制刷新两次，失败回源有短暂冷却。

发布请求示例：

```json
{
  "content": "X-Pulse 开发记录",
  "idempotencyKey": "unique-request-0001",
  "allowUrl": false,
  "splitUrlToReply": false
}
```

相同键和请求返回原任务；更换正文或选项后复用旧键返回 `409`。正文遵循 X 的 280 加权字符规则。含 URL 需要 `allowUrl=true` 或拆分回复；主帖与回复分别计费。

## 验证

```sh
pnpm typecheck
pnpm test
pnpm test:integration
pnpm smoke
```

集成测试需要容器和数据库迁移，只清理自身创建的数据。HTTP 冒烟测试启动临时 API，检查鉴权、缓存、幂等发布与账本。设置 `SMOKE_STORAGE_MODE=persistent` 可验证持久化模式，并保留带 `smoke-` 前缀的 Mock 发布记录。GitHub Actions 执行同一套验证。

## 目录与后续阶段

- `apps/api`：Fastify 路由、配置和启动入口
- `packages/core`：预算、榜单、发布服务与内存/Mock 实现
- `packages/gateway`：TwitterAPI.io 读取和 X OAuth 1.0a 写入适配器
- `packages/database`：Prisma 模型、迁移、PostgreSQL 仓储与 Redis 缓存
- `scripts`：HTTP 冒烟验证
- `docs`：原始方案和实施说明

真实适配器已通过注入 HTTP/客户端的测试，尚未使用真实凭据进行收费联调。真实模式要求持久化、管理员 token、服务凭据和明确的价格配置。

“热门榜单”是单页搜索候选集的本地排序，未承诺全站覆盖。真实热帖搜索目前支持全球候选集，地区仅用于趋势接口。

后续阶段包括 Next.js 五个业务页面、Cookie 登录、收藏、草稿、媒体、BullMQ 定时任务、凭据加密管理和部署。当前媒体、排期和真实连通性检测接口返回 `501`。

设计调整和运行边界见[实施说明](docs/implementation.md)。[原始方案](docs/x-pulse-plan.md)保留为需求参考，接口行为以代码和本说明为准。仓库尚未指定开源许可证。
