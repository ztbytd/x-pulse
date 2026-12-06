# MVP 测试记录

## 2026-12-07 自动发帖

- 最终单元测试 273 项、隔离 PostgreSQL/Redis 集成测试 27 项、浏览器测试 24 项（23 项根路径、1 项 `/x-pulse` 子路径）全部通过。全仓类型检查、API/Web 生产构建、HTTP 冒烟与差异检查通过。
- 新增真实网关、领域服务、发布服务的组合测试，仅替换供应商传输与 X 写入适配器。验证查询规划、检索正文、生成、独立复核、禁词重写、来源保留、共享预算和到点仅发送一次；试运行没有发布请求。
- 排期验证覆盖随机时间稳定、时区/夏令时、暂停、改期重新取材、过期跳过、跨版本当日篇数、并发 Worker、未知结果不重发，以及大量未来/跳过/失败记录不遮蔽待执行任务和近期真实发布。
- 配置验证覆盖加密保存、密钥脱敏、空值保留、四种检索服务独立凭据、跨网站地址变更重新输入密钥、HTTPS/DNS 地址检查、超时、响应体大小和上游错误脱敏。Brave 的中文等语言代码已按服务枚举映射。
- 浏览器回归中修复手机“新建计划”被全局样式隐藏、试运行失败误报成功及表单可访问名称定位问题。新增页面沿用现有紧凑样式，并人工检查桌面、390px 手机表单和系统设置卡片。
- 本地真实数据库增加两张自动发帖表，原发布记录、草稿、加密配置数量保持一致。真实 X 授权及已发布帖子保留，未创建真实自动计划。没有新的模型/检索凭据，本次未调用真实付费 AI/检索接口，也未通过测试向 X 发帖。

自动计划共用自动发送锁；手动发布保持即时发送，不与自动任务共享间隔锁。供应商的实际模型能力、账户额度和真实检索结果需在保存对应 Key 后通过设置页与试运行验证。

## 2026-12-07 本地单次真实发布测试

- 管理员确认文案后，通过本机代理与已授权 OAuth 2.0 账号，仅向 `POST /2/tweets` 提交一次纯文字请求；未启动真实榜单读取、关键词巡检或排期执行。
- X 返回 HTTP 402、`Payment Required`、`https://api.x.com/2/problems/credits-depleted`，没有帖子编号。本次发布失败，未自动重试；实际费用以供应商账单为准。
- 原适配器未识别 402，曾将任务误标为结果未知。已修正为 `X_CREDITS_DEPLETED`；主帖拒绝标 failed，回复拒绝保留主帖并标 partial。该错误不加入自动重试列表，账本仍保留保守费用估算。
- 本次记录已依据明确的 402 响应核对为余额不足、发布失败。后台网页保持 Mock，真实发布测试由独立一次性程序复用正式发布服务执行。
- 修复后 212 项单元测试通过，API 构建、Web 类型检查和差异检查通过。需要在 X 开发者控制台补充 API 额度后，由管理员重新发起测试；本次没有购买额度。

## 2026-12-07 OAuth 2.0 更新

- 类型检查、API 编译和 Web 生产构建通过。
- 单元测试 207 项通过，覆盖 PKCE S256、会话绑定、state 过期和重放、客户端替换、令牌轮换、权限减少、错误脱敏，以及 Bearer 图片/ALT/发布兼容。
- PostgreSQL、Redis、BullMQ 集成测试 23 项通过。新增用两个独立持久化连接和两个 OAuth 服务实例验证加密恢复、共享刷新锁和旋转令牌只兑换一次。
- 浏览器 16 个用例全部通过；回调用例最初因加载提示与结果提示同时使用 status role 而发生定位冲突，缩小定位后重跑 OAuth 两项通过。
- `/x-pulse` 子路径浏览器回归 1 项通过；上线后额外 13 项 HTTPS 验收通过，覆盖版本身份、登录 Cookie、OAuth 配置与回调、跨站拒绝、无效输入、原 Key 保留、演示模式以及桌面/手机布局。手机截图等待侧栏过渡结束和授权状态加载完成后复核。
- 真实 X 授权服务由测试替身覆盖，未使用管理员真实 X 凭据发帖。线上授权需填写 Client ID/Secret 并由管理员在 X 确认。
- 部署前从阿里云主机直接连接 `api.x.com:443` 与 `x.com:443` 均超时；环境未配置 HTTP/HTTPS 代理。该网络条件会阻止真实授权码兑换，代码部署和本地协议验证可独立完成。

验证日期：2026-12-06。默认使用合成 Mock 数据或注入的上游客户端，不使用真实收费账号发帖。

## 测试环境与结果

| 验证层 | 环境 | 结果 |
| --- | --- | --- |
| 类型与构建 | Windows、Node.js 24.21、pnpm 11.25、TypeScript 5.9 | 全工作区类型检查、API 构建、Next.js 生产构建通过 |
| 单元与 HTTP 契约 | Windows 与 Linux 容器，Vitest，18 个文件 | 两种环境均 174 项通过 |
| 持久化集成 | Windows 与 Linux 容器，实际 PostgreSQL 16、Redis 7、BullMQ，4 个文件 | 两种环境均 22 项通过 |
| 浏览器工作流 | Playwright、Chrome，生产构建 | 14 项通过 |
| 共享主机子路径 | `/x-pulse` 构建，Cookie/API/资源/图片/导航 | 1 项完整浏览器流程通过 |
| 阿里云公网验收 | 显式管理员、真实 HTTPS、Mock 持久化 | 11 项检查通过 |
| HTTP 冒烟 | 独立临时 API | 内存与持久化模式均通过 |
| 依赖审计 | 完整依赖与开发依赖 | 已知漏洞 0 项 |
| 容器构建 | Linux Debian、Node.js 24 | 冻结锁文件安装、Prisma 生成、API/Web 生产构建通过 |
| HTTPS 编排 | 隔离 Docker Compose 项目 | 迁移、API、Worker、Web、Nginx、备份服务启动通过 |
| 恢复与幂等 | 停止/恢复 Worker，重启 API、Web 和 Worker | 排期恢复后仅发布一次；草稿、图片、任务和幂等身份保留 |
| 数据库备份 | 实际 pg_dump、gzip、psql | 备份完整性校验通过，成功还原到独立空库 |

## 覆盖内容

- 读取：过滤、排序、候选去重、高级查询语法、并发缓存合并、失败冷却、强制刷新限流、过期快照、预算不足降级。
- 预算：整数微美元、并发原子预留、跨进程最新上限、月界、在途与未知敞口、未尝试步骤释放、70% 缓存延长和巡检降频、100% 阻断收费调用。
- 发布：URL 计费确认与拆链、加权字符、幂等冲突、响应丢失后复用请求、主帖与回复部分成功、未知结果不重发、进行中账号凭据快照及并发账号切换。
- 媒体：最多四图、真实 MIME/文件结构/完整解码、尺寸与体积上限、损坏 PNG CRC、ALT 版本、顺序、引用保护、跨模式和失效附件。
- 草稿与专题：保存、恢复、删除、编辑、启停、周期持久化和最近成功巡检时间。
- 排期：创建、取消、延迟执行、重启恢复、队列故障后重新投递、配置/预算阻塞恢复、有界安全重试、不重复主帖。
- 认证与凭据：登录失败次数、会话签名与撤销、Cookie 属性、跨站收费 GET 防护、代理白名单、AES-GCM 随机性与篡改、掩码响应、清除停用、Mock 不伪造验证成功。
- 界面：五个导航页面、手机抽屉与无横向溢出、桌面双栏、表单错误、图片排序、ALT 保存失败阻止提交并明确重试。

生产 HTTPS 验证使用本次生成的临时测试 CA，客户端显式信任该 CA，未关闭 TLS 证书校验。还验证了 HTTP 308 跳转、Secure/HttpOnly/SameSite Cookie、上传/预览响应保护、凭据全流程和退出撤销。

本机 HTTPS 缓存查询样本：100 次请求、并发 10，全部命中缓存，p50 18.8 ms、p95 37.9 ms。该结果包含 Nginx、Next.js、API、Redis/PostgreSQL 的本机链路，不代表远程网络或供应商响应时间的保证。

## 复现命令

```sh
pnpm install --frozen-lockfile
pnpm db:generate
pnpm infra:up
pnpm db:migrate
pnpm typecheck
pnpm build:web
pnpm test
pnpm test:integration
pnpm smoke
pnpm test:e2e
pnpm audit --audit-level high
```

持久化 HTTP 冒烟设置 `SMOKE_STORAGE_MODE=persistent` 后再次运行 `pnpm smoke`。PowerShell 使用 `$env:SMOKE_STORAGE_MODE='persistent'`；Linux 可运行 `SMOKE_STORAGE_MODE=persistent pnpm smoke`。

集成测试使用独立随机 PostgreSQL schema 与 Redis 命名空间，只清理本次测试数据；不要指向生产数据库。浏览器测试自行启动 3100/4100 端口的 Mock 服务，图片写入忽略目录 `test-results/media`。需要这两个端口空闲。Windows 默认使用已安装的 Chrome；其他环境先执行 `pnpm exec playwright install --with-deps chromium`。

生产编排按 [部署说明](deployment.md) 在隔离项目启动，再运行 `node scripts/production-smoke.mjs`。必须显式设置 `TEST_ALLOW_DISPOSABLE_DATA=true`，并提供 `TEST_BASE_URL`、`TEST_LOGIN_FILE`（JSON：`username`、`password`）。自建测试 CA 通过 `TEST_CA_FILE` 指定，HTTP 跳转通过 `TEST_HTTP_BASE_URL` 验证。该脚本会覆盖并清除测试实例的读取凭据，创建草稿、图片和发布记录，只用于可丢弃的 Mock 实例。

`TEST_RESULT_FILE` 可保存无凭据的任务身份；重启服务后，设置 `TEST_RECHECK_FILE` 指向该文件再次运行，核对数据持久化、排期不重复及缓存并发。验证 Worker 恢复时，可先停 Worker，待脚本打印排期已保存后再启动。

## 本次修复的回归

测试与审查中修复了代理 Host 与空 DELETE 处理、媒体响应头保留、损坏图片、上传超时、未知费用敞口、媒体引用竞态、进行中账号切换、专题按钮重叠，以及 Docker Web 工作目录和构建环境等问题。

依赖审计后将 Sharp 更新至 0.35.6，并将 Prisma 使用的 Effect 3 依赖固定到含补丁的 3.22.1；重新执行媒体和数据库回归。相关公告：[Sharp](https://github.com/advisories/GHSA-wq5f-xc86-pv6w)、[Effect](https://github.com/advisories/GHSA-7589-6fvf-x4pw)。

## 未验证的外部条件

真实上游的权限、费率、媒体上传及最终发帖结果仍需真实账号小额联调。已连接阿里云 VPS，复用既有 Caddy HTTPS 入口上线 `/x-pulse/`；没有创建新的域名或证书签发流程。线上版本与验收结果见 [阿里云部署记录](aliyun-deployment.md)。

GitHub Actions 工作流已包含安装、审计、迁移、类型、构建、单元、集成、冒烟和浏览器测试。远端运行受 GitHub 账户付款/消费额度问题阻止，不能将其标记为 CI 已通过。按用户选择，此次使用本地 Windows/Linux 验证、固定提交构建、SSH 上传、SHA-256 与公网浏览器验收发布，不依赖 GitHub Actions。

测试覆盖上述路径，不代表不存在缺陷。结果未知的外部写入需人工核对，保留预算敞口直到供应商账单确认。
