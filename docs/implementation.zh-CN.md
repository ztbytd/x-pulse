# MVP 实施说明

[English](implementation.md) | 简体中文

当前实现连接 Next.js 六个业务页面与 Fastify API，覆盖登录、热门候选集与专题查询、收藏与草稿、图文发布、定时排期、自动发帖、预算账本和凭据管理。界面支持简体中文、英文、日文、韩文和西班牙文。默认使用合成 Mock 数据；真实模式需要持久化存储、自己的供应商账号和网络连接。

自动发帖的检索、生成、预览确认与执行流程见 [自动发帖说明](automation.zh-CN.md)；X 账号授权见 [OAuth 2.0 配置](x-oauth2.zh-CN.md)。本文描述基础数据与发布机制，接口和字段以当前源码为准。

## 运行拓扑

| 模式 | 数据与队列 | 调度执行 | 重启后的数据 |
| --- | --- | --- | --- |
| 本地内存 | Memory Store 与进程内队列 | API 进程内调度器 | 业务记录、排期和保存凭据清空 |
| 持久化 | PostgreSQL、Redis、BullMQ | 独立 Worker | 数据库和队列保留，重启后恢复待处理任务 |

开发启动器 `pnpm dev` 运行 Web 与 API，持久化模式还启动 Worker。`pnpm start` 使用构建产物运行相同拓扑。独立 Worker 通过 `pnpm worker` 启动，要求 `STORAGE_MODE=persistent`。

API 与 Worker 共享 PostgreSQL、Redis、媒体目录、运行模式和凭据主密钥。推荐部署结构为一个 Web、一个 API 和独立 Worker；多 API 副本部署前需将进程内强制刷新限流迁入共享存储。生产编排、HTTPS 与备份见[部署说明](deployment.zh-CN.md)。

## 页面与访问控制

浏览器通过 Next.js 的白名单同源代理访问 `/api/backend/v1/...`。代理转发会话 Cookie，限制允许的方法、路径、请求体大小和请求来源，不向浏览器注入机器 Bearer token。

管理员密码使用 bcrypt 哈希。登录签发 12 小时 JWT 会话，Cookie 使用 HttpOnly、SameSite=Lax；退出会撤销该会话。真实模式或非本机监听要求显式管理员配置、Secure Cookie 和 HTTPS 来源。本机 Mock 在无自定义登录时提供 `admin / xpulse-demo`。

API 同时保留 `ADMIN_TOKEN` 供受控机器请求使用。Cookie 请求校验可信来源，登录失败有次数限制。凭据、会话 token 和上游原始错误不会作为业务错误详情返回。

## 读取、缓存与专题监控

1. 查询键包含运行模式和完整筛选条件；关键词去除首尾空白，保留大小写与高级搜索语法。
2. 榜单默认缓存 15 分钟，趋势缓存 30 分钟。预算达到 70% 时，新榜单缓存至少保留 30 分钟，用户配置的更长 TTL 保留。锁内再次检查缓存，合并并发请求和强制刷新。
3. 上游失败使用 15 秒冷却，避免同一批并发请求依次重复付费回源。
4. 读取后去重、过滤并本地排序。帖子最近快照保存在 PostgreSQL，趋势历史保存在 Redis 30 天。
5. 上游故障或预算不足时返回已有快照，并明确标注过期状态、更新时间及原因；无历史数据时返回错误。

热门搜索的统计范围为单页搜索候选集，每页最多 20 个候选；地区目前用于趋势接口。综合热度沿用原方案的点赞、转发、回复和浏览量加权公式。

专题支持关键词、最低点赞、语言、基础周期与启停设置。Worker 检查到期专题，通过同一榜单服务读取并记录最近成功巡检时间；失败回源不会伪造成功更新时间。预算使用比例达到 70% 时周期加倍，达到 100% 时暂停收费巡检。

## 媒体与发布

图片限制为最多四张不同 JPG、PNG、WEBP，单张不超过 5 MiB、总像素不超过 4000 万。服务端核对声明 MIME 与文件内容，使用 Sharp 完整解码验证，保留原始文件供发布使用。

文件与元信息使用随机内部 UUID 保存于 `UPLOAD_DIR`，不采用用户文件名构造路径。预览、ALT 更新与删除均受鉴权和模式校验。草稿、发布记录或未取消排期引用的图片不能删除；媒体锁协调引用创建、编辑和删除。

ALT 修改递增媒体版本。浏览器发布标识包括正文、链接策略、媒体顺序、ALT/版本及排期时间，按模式与管理员账号分别暂存。失效附件恢复时阻止提交，需用户重新选择或明确移除。

立即发布按以下顺序执行：

1. 验证正文、内部媒体标识、当前模式、版本和文件内容；允许仅图片无正文。
2. 固定本次逻辑发布的凭据快照，预留图片上传、ALT、主帖与可选回复的组合预算。
3. 保存幂等任务，逐张上传图片和设置 ALT，再发布主帖。
4. 主帖 ID 落库后才发送可选回复，最后结算并保存结果。

真实图片使用官方单请求 `/2/media/upload`，ALT 使用 `/2/media/metadata`，每次请求均有超时，无无限状态轮询。上游媒体 ID 只由服务端上传结果产生，浏览器提交的内部媒体 UUID 需经过解析。

已确认的全部帖子 ID 可在最终存储短暂失败后恢复为完成状态。主帖结果不明时记录 `uncertain`，主帖成功、回复未确认时记录 `partial`；不会自动重发主帖。

## 排期与恢复

排期保存未来的含时区时间、正文、媒体及其版本，并在到期执行时上传媒体，避免提前上传后失效。浏览器显示本地时区，服务端持久化时间点。

PostgreSQL 任务状态与唯一幂等键保证恢复身份，BullMQ 负责唤醒。队列暂不可用时先保留数据库记录，恢复流程重新投递。API 与 Worker 对任务认领、执行和取消使用并发保护；仅 `scheduled`、`blocked` 可取消。

预算或凭据不可用时进入 `blocked`，恢复后重新检查。确定主帖尚未发送的限流拒绝或上传失败可按 1、5、15 分钟间隔进行有界重试；每次真实请求保留对应费用估算。未知主帖结果及部分发布结果进入人工核对状态，不自动再次发送。

## 预算账本

金额使用整数微美元，1 USD = 1,000,000 微美元；账本月份采用 UTC，在途调用结算到其发起月份。

PostgreSQL 按月份获取事务 advisory lock，在同一数据库快照中汇总已结算、未知费用和在途预留。持久化预留同时读取保存的最新预算，避免旧进程配置绕过预算上限。偏好保存后 API 应用新值，Worker 每轮处理前重新读取配置。

发布组合先原子预留总额，逐步骤记录可能已收费的敞口。失败后仅释放确定未尝试的后续步骤；网络超时、429、4xx 或未知响应不能据此认定免费。纯本地凭据检查失败没有触网，可以释放对应额度。原始预留金额保留在审计中。

`uncertain` 账本费用按已尝试步骤的保守上界保留。进程中断后没有结算的在途预留也不自动释放。当前没有供应商自动对账功能，需结合供应商账单与账号记录核对；费用视图展示本地估算，不作为供应商实际账单。

按 2026-12-06 核对的公开 X 通用费率，文本帖子 $0.015、含 URL 帖子 $0.200，文本主帖加含链接回复合计 $0.215。费率均由服务端配置，账户价格需在启用真实模式前再次核对。[X 计费说明](https://docs.x.com/x-api/getting-started/pricing)

TwitterAPI.io 的单页搜索最多 20 条，当前按整页配置保守估算，空结果不自动记为免费；趋势请求固定 `count=15`，总费率单独配置。[搜索接口](https://docs.twitterapi.io/api-reference/endpoint/tweet_advanced_search)、[趋势接口](https://docs.twitterapi.io/api-reference/endpoint/get_trends)、[价格说明](https://docs.twitterapi.io/pricing)

## 凭据与模式隔离

`MASTER_KEY` 为 64 位十六进制字符串。凭据字段分别使用 AES-256-GCM 加密，带随机 nonce、认证标签以及绑定服务和字段的附加认证数据。设置页保存完整新凭据，响应仅包含掩码状态及尾部四位。

设置中的加密记录优先于环境变量。清除操作保存禁用记录，阻止环境变量继续回退；重新保存完整值后启用。主密钥变化导致旧记录不能解密时，服务返回明确配置错误，不将错误凭据用于上游请求。

一次逻辑发布使用固定的凭据实例，使图片上传、ALT、主帖和回复使用同一账号；新的逻辑发布读取最新配置。连接测试单独配置价格并经过预算预留，Mock 检查明确返回“未验证”，不会访问真实服务。

Mock 与真实模式的缓存、收藏、草稿、发布历史、专题、排期、队列和浏览器暂存空间分开。当前凭据配置由同一个管理员管理，切换模式不会自动切换凭据库。所有 Mock 上游操作使用合成数据且费用为零。

## API 概览

浏览器入口为 `/api/backend/v1/...`，直接 API 入口为 `/api/v1/...`。机器客户端使用 `ADMIN_TOKEN` 直接访问 API；Web 代理只转发会话 Cookie，不转发 Bearer 凭据。

| 接口组 | 路由与方法 |
| --- | --- |
| 会话 | `GET auth/session`、`POST auth/login`、`POST auth/logout` |
| 读取 | `GET hot/posts`、`GET hot/trends`、`GET search/posts` |
| 专题 | `GET/POST keywords`、`PUT/DELETE keywords/:id` |
| 收藏 | `GET/POST bookmarks`、`DELETE bookmarks/:id` |
| 草稿 | `GET/POST drafts`、`PUT/DELETE drafts/:id` |
| 媒体 | `POST media/upload`、`GET/PUT/DELETE media/:id`、`GET media/:id/content` |
| 发布 | `POST posts/publish`、`GET posts/tasks` |
| 排期 | `POST posts/schedule`、`GET posts/scheduled`、`DELETE posts/scheduled/:id` |
| 费用 | `GET billing/summary`、`GET billing/usage` |
| 偏好与状态 | `GET settings`、`GET/PATCH preferences` |
| 凭据 | `GET settings/credentials`、`PUT/DELETE settings/credentials/:provider`、`POST settings/test-connection` |

表中路由均相对于对应入口。上传为单文件 `multipart/form-data`，其余写请求使用 JSON。媒体 ID 为服务生成的内部 UUID；发布/排期请求提交 `mediaIds` 和对应 `mediaVersions`。排期使用独立的 `scheduledAt` 含时区字段。

榜单支持 `limit=10|20`、`lang`、`minLikes`、`sortBy=score|likes|views|retweets`、`windowHours=24|168`、`excludeReplies=true|false`、`excludeRetweets=true|false`、`woeid` 和 `forceRefresh=true|false`，搜索接口额外需要 `q`。月账本支持 `month=YYYY-MM`。
## 验证与实际运行范围

测试覆盖领域服务、HTTP 路由、PostgreSQL/Redis 并发、调度恢复和浏览器工作流；具体环境与最新结果见[测试记录](testing.zh-CN.md)。

自动化测试中的真实接口适配、协议和错误分支使用注入客户端验证。正式使用前需在自己的目标部署环境核对服务权限、实际价格、网络和账号行为。
