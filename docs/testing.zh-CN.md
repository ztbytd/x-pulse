# 测试与验证

[English](testing.md) | 简体中文

自动化测试使用合成数据和注入的供应商客户端，不需要真实 X、AI 或检索密钥。集成测试使用 PostgreSQL、Redis 和 BullMQ；浏览器测试启动独立内存 Mock 服务。测试实例应与日常使用和生产实例分开。

## 已记录的基线

2026-12-07 界面国际化版本记录的验证结果为：322 项单元测试、28 项持久化集成测试和 42 项浏览器用例（根路径 39 项、子路径 3 项）通过；全仓类型检查、根路径及 `/x-pulse` 构建、HTTP 冒烟与差异检查通过。这里记录的是该版本的验证结果，当前提交的结果以本地执行输出或对应 CI 运行记录为准。

## 本地复现

要求 Node.js >= 22.13（CI 使用 Node 24）、pnpm 11.25 和可运行 Docker Compose 的环境。先复制根目录 `.env.example` 为 `.env`，保留 Mock 配置，核对数据库和 Redis 使用的是独立开发实例。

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
pnpm exec playwright install --with-deps chromium
pnpm test:e2e
```

Windows 默认使用已安装的 Chrome；未安装 Chrome 时，安装 Playwright Chromium，或通过 `PLAYWRIGHT_EXECUTABLE_PATH` 指定浏览器。Linux 的 `--with-deps` 可能需要安装系统依赖的权限。

集成测试读取 `DATABASE_URL`、`REDIS_URL`，默认端口为 15432 和 16379。它们使用随机 PostgreSQL schema 和 Redis 命名空间，并清理本次创建的数据。数据库账号需要创建和删除测试 schema 的权限。不要指向生产库或共享业务 Redis。

根路径浏览器测试需要空闲的 3100、4100 端口，媒体写入忽略目录 `test-results/media`。先停止使用同一构建目录的开发/生产 Web，再执行构建。

持久化 HTTP 冒烟：

```sh
SMOKE_STORAGE_MODE=persistent pnpm smoke
```

PowerShell 对应设置为 `$env:SMOKE_STORAGE_MODE='persistent'`，再执行 `pnpm smoke`，结束后清除该环境变量。

子路径浏览器验证需要单独构建，使用 3111、4111 端口：

```sh
NEXT_PUBLIC_BASE_PATH=/x-pulse pnpm build:web
pnpm test:subpath
```

PowerShell 先设置 `$env:NEXT_PUBLIC_BASE_PATH='/x-pulse'` 再构建和运行测试。结束后清除该变量；恢复根路径使用前重新构建。两套测试不可同时写同一个 `apps/web/.next`。

## 主要覆盖范围

- 读取与缓存：筛选、排序、去重、高级查询、并发合并、失败冷却、强制刷新限流、过期快照和预算不足降级。
- 预算：整数微美元、原子预留、月界、未知费用、未尝试步骤释放、共享预算更新及费用审计。
- 发布与媒体：加权字符、链接策略、幂等冲突、响应丢失、部分成功、未知结果不重发、图片解码、顺序、ALT 版本及引用保护。
- 持久化与调度：队列故障恢复、任务认领、取消、凭据/预算阻塞、有界安全重试与重启恢复。
- 自动发帖：固定/间隔/随机时间、时区与夏令时、来源检索、生成与复核、禁词重写、重复检查、预览确认和到点发送。
- 认证与凭据：Cookie、会话撤销、登录限制、代理白名单、跨站请求校验、AES-GCM、掩码响应、清除停用及 OAuth 2.0 PKCE/令牌轮换。
- 界面国际化：五种语言、六个业务页、移动布局、偏好保存、跨标签同步、正文/表单保留及错误翻译。

单元/集成测试中的模型输出、检索结果与 X 响应使用 fixtures。真实供应商的权限、价格、网络和最终行为需要在目标部署中核对，不能从 Mock 结果推定。

## 生产编排的隔离验收

按 [Docker 部署说明](deployment.zh-CN.md) 创建可丢弃的 Mock 实例后，可执行 `node scripts/production-smoke.mjs`。该脚本会覆盖并清除测试实例的读取凭据，创建草稿、图片与发布记录，因此必须显式设置 `TEST_ALLOW_DISPOSABLE_DATA=true`。

提供 `TEST_BASE_URL`、`TEST_LOGIN_FILE`（包含 `username`、`password` 的受保护 JSON 文件）；自建测试 CA 使用 `TEST_CA_FILE`，HTTP 跳转验证使用 `TEST_HTTP_BASE_URL`。登录文件不得提交到 Git。

`TEST_RESULT_FILE` 可保存无凭据的任务身份。重启后将 `TEST_RECHECK_FILE` 指向该文件再次运行，可核对数据持久化和排期唯一性。检查 Worker 恢复时，先停 Worker，待脚本打印排期已保存后再启动。

备份验证应实际还原到独立空数据库与空媒体目录，并保留匹配的主密钥。步骤见 [原生部署模板](../deploy/native/README.zh-CN.md) 或 Docker 部署说明。

## 持续集成与依赖

[CI 工作流](../.github/workflows/ci.yml) 包含锁文件安装、依赖审计、迁移、类型、构建、单元、集成、冒烟及根路径浏览器测试。子路径浏览器验证按上面的独立构建流程执行。

可通过 `pnpm audit --audit-level high` 检查当前依赖公告。审计结果随依赖和公告更新而变化；在 issue 或 PR 中记录实际运行命令、提交号与结果，不提交测试凭据、个人账号截图或真实供应商响应。
