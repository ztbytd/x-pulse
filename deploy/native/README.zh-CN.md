# Ubuntu 24 原生部署模板

[English](README.md) | [简体中文](README.zh-CN.md)

本目录用于已有 Caddy、PostgreSQL 16 的 Ubuntu x86_64 主机。Web、API、Worker 与专用 Redis 均以 `xpulse` 用户运行。Caddy 只反代 `127.0.0.1:3210`；Next 的同源代理连接 `127.0.0.1:4210`，API 和 Worker 使用 `127.0.0.1:6381` 的 Redis。无需新增 Docker、Nginx 或另一套证书服务。

## 目录与构建

```text
/opt/xpulse/runtime/node/                 独立 Node 24，bin/node 为固定入口
/opt/xpulse/runtime/redis/bin/            独立 redis-server、redis-cli 二进制
/opt/xpulse/releases/<sha>/               Linux 构建产物、workspace 依赖、迁移
/opt/xpulse/current -> releases/<sha>     当前版本
/etc/xpulse/xpulse.env                    API、Worker、备份环境变量
/etc/xpulse/web.env                       Web 环境变量，不含密钥
/etc/xpulse/redis.conf                    专用 Redis 配置，包含密码
/var/lib/xpulse/uploads/                  媒体文件及 metadata，API/Worker 共享
/var/lib/xpulse/next-cache/               Next 运行缓存
/var/lib/xpulse/redis/                    Redis AOF/RDB
/var/backups/xpulse/                      数据库及媒体备份
```

由管理员创建不可登录的系统用户 `xpulse`，代码与私有 Node、Redis 二进制由 root 所有且可供 xpulse 读取执行。创建数据及备份目录并设置 `xpulse:xpulse`、`0700`；配置目录使用 `root:xpulse`、`0750`，三个配置文件使用 `root:xpulse`、`0640`。确认 PostgreSQL 16 客户端、Bash、tar、gzip、util-linux 已存在。不安装或停用系统 Redis，也不需要全局 Node；私有 Redis 二进制应核对版本、来源及本机动态库兼容性。

在 Linux 构建，按锁文件安装依赖后依次执行 `pnpm db:generate`、`pnpm build`；子路径部署在构建时设置 `NEXT_PUBLIC_BASE_PATH=/x-pulse`。迁移时显式加载生产 `DATABASE_URL` 后执行 `pnpm db:migrate`。Prisma CLI 是开发依赖，生成和迁移前不要删除。Next 当前不是 standalone，发布包须保留 workspace 依赖和 `apps/web/.next`；不要上传 Windows `node_modules`、根 `.env` 或 `apps/web/.env*`。

每个版本发布前，将 `apps/web/.next/cache` 迁移或清空后替换为指向 `/var/lib/xpulse/next-cache` 的符号链接。服务只能写上述持久目录，不能修改版本代码。

已提交并测试的干净工作区可运行 `node scripts/package-native.mjs <打包输出目录>`。该命令在本地 Docker 中构建 Linux 发布包，写入完整 Git 提交号、构建时间和路径前缀，输出归档及 `.sha256` 校验文件；默认前缀为 `/x-pulse`。上传后先校验 SHA-256，再解压到对应提交目录。此流程不依赖 GitHub Actions。

## 环境变量

`web.env` 仅包含：

```ini
API_BASE_URL=http://127.0.0.1:4210
NEXT_PUBLIC_BASE_PATH=/x-pulse
```

`xpulse.env` 至少配置以下值，示例中的占位符必须替换。EnvironmentFile 不是 shell 脚本，不写 `export`、变量替换或命令替换；密码 URI 使用 URL 编码。bcrypt 的 `$` 在此文件中保持字面值。

```ini
HOST=127.0.0.1
PORT=4210
STORAGE_MODE=persistent
MOCK_MODE=true
DATABASE_URL=postgresql://xpulse:<URL编码后的密码>@127.0.0.1:5432/xpulse?schema=public
DATABASE_POOL_MAX=4
REDIS_URL=redis://:<URL编码后的密码>@127.0.0.1:6381/0
UPLOAD_DIR=/var/lib/xpulse/uploads
ADMIN_USERNAME=<管理员名>
ADMIN_PASSWORD_HASH=<bcrypt哈希>
ADMIN_TOKEN=<至少32字符随机值>
SESSION_SECRET=<至少32字符随机值>
MASTER_KEY=<固定64位十六进制密钥>
COOKIE_SECURE=true
COOKIE_PATH=/x-pulse
ALLOWED_WEB_ORIGINS=https://<实际域名>
X_OAUTH2_REDIRECT_URI=https://<实际域名>/x-pulse/oauth/x/callback
MONTHLY_BUDGET_USD=10
CACHE_TTL_SECONDS=900
BACKUP_DIR=/var/backups/xpulse
BACKUP_RETENTION_DAYS=14
```

即使先用 Mock，也配置正式登录，避免公开域名启用本地演示账号。`MOCK_MODE=false` 时，另外填入已核实的 `READ_PAGE_COST_MICROS`、`TRENDS_REQUEST_COST_MICROS`、`X_TEXT_COST_MICROS`、`X_URL_COST_MICROS`、`X_MEDIA_UPLOAD_COST_MICROS`、`X_MEDIA_METADATA_COST_MICROS`。上游凭据可通过应用设置加密保存。API/Worker 必须使用同一 MASTER_KEY、PG、Redis、UPLOAD_DIR；已有数据库偏好优先于预算和缓存的环境默认值。

PostgreSQL 复用既有实例，仅新建 `xpulse` 数据库与非超级用户 `xpulse` role；迁移权限限制在此库。设置 `DATABASE_POOL_MAX=4` 后，API、Worker 各最多 4 个池连接，总计最多 8 个，另为迁移、备份及其他应用留余量；不配置时每个池默认上限为 10。

`redis.conf` 由管理员生成，不提交密码。至少设置：

```conf
bind 127.0.0.1
protected-mode yes
port 6381
requirepass <随机密码>
dir /var/lib/xpulse/redis
pidfile /run/xpulse-redis/redis.pid
appendonly yes
appendfsync everysec
maxmemory 64mb
maxmemory-policy noeviction
daemonize no
supervised no
logfile ""
```

`maxmemory` 是 Redis 数据内存限制，不等于进程 RSS 上限；AOF 重写也需要额外内存。服务使用固定缓存和 BullMQ 前缀，因此此实例不得与另一个 X-Pulse 部署共用同一逻辑 DB。仅允许 loopback 访问，不改动既有应用的 Redis 配置。

Redis 服务使用私有二进制及 `Type=simple`，不要求二进制编译 libsystemd 通知支持。停止时由 systemd 发送 SIGTERM，等待 Redis 完成持久化退出；不通过带密码的 redis-cli 命令行关闭。无需执行 apt/dpkg 或操作系统默认 Redis 服务。

API/Worker 使用 `Wants`、`After` 拉起 Redis，不绑定其进程存活；短暂 Redis 重启由客户端重连或应用失败重启恢复，避免依赖停止把应用永久留在 stopped 状态。

## systemd 与 Caddy

以 root 将本目录 `*.service`、`*.timer` 安装到 `/etc/systemd/system/`（模式 `0644`），将 `backup.sh` 安装或保留为可执行 `0750`。可先在 Linux 执行：

```sh
bash -n /opt/xpulse/current/deploy/native/backup.sh
systemd-analyze verify /etc/systemd/system/xpulse-{api,web,worker,redis,backup}.service /etc/systemd/system/xpulse-backup.timer
systemctl daemon-reload
systemctl enable --now xpulse-redis.service xpulse-api.service xpulse-worker.service xpulse-web.service
systemctl enable --now xpulse-backup.timer
```

Web 的 `MemoryMax=192M`、API/Worker 各 `128M`；Node old-space 分别为 96/64/64 MiB，为堆外和原生依赖留空间。达到硬上限会被终止并重启，部署后检查峰值 RSS、OOM 与延迟。未设置 V8 不兼容的 `MemoryDenyWriteExecute`。Web 只加载 `web.env`，并在其 mount namespace 隐藏敏感配置与业务数据。

Caddy 在现有 HTTPS 站点块内导入本目录 `xpulse.caddy`，匹配 `/x-pulse` 与 `/x-pulse/*`，保留完整前缀及 Host 反代 `127.0.0.1:3210`；继续使用既有 HTTPS 和证书管理。不要使用剥前缀的 `handle_path`，也不要把 API、Redis、PG 端口对公网开放。通过 `journalctl -u xpulse-api -u xpulse-worker -u xpulse-web` 查看日志；API `/health` 是存活探针，仍需实际登录、读取和排期验证。公开版本清单为 `/x-pulse/release.json`。

更新时先暂停备份 timer 并确认 backup service 已结束，再停止 API、Worker、Web；部署新版本、迁移后原子切换 `current`，重启应用并恢复 timer。不要同时使用 `pnpm start`，该脚本会额外启动 API/Web/Worker。Worker 启动与每 15 秒巡检会从 PostgreSQL 恢复待入队任务；发布结果不确定的任务不会自动重发。

## 一致备份与恢复

timer 按服务器本地时间每日 03:20 触发并随机延迟最多 10 分钟；`Persistent=true` 会在漏跑后补跑。备份会产生短暂 API 维护窗口：systemd 的 `Conflicts` 与顺序依赖先优雅停止 API、Worker；备份结束或失败后，`OnSuccess`/`OnFailure` 会重新启动二者。Web 保持运行，期间请求可能提示 API 不可用。该行为会启动原本已停止的两个服务；计划停机期间应停用 timer。备份期间不要发布版本或手动启动写入进程。

脚本以 xpulse 身份再次确认两个写入服务已停止，再做全库 `pg_dump` 与整个 uploads 的 tar，验证归档和校验和，最后原子重命名完成目录。此方案在所有写入均来自这两个服务、且备份期间无外部写入的条件下保持数据库与媒体一致；在线 PG dump 本身无法提供跨文件系统原子快照。文件锁防止重叠备份，失败会移除未完成目录，保留最近 14 天完整备份。备份只有 `/var/backups/xpulse` 写权限，不会修改媒体或数据库。`DATABASE_URL` 的 `schema` 参数不会传给 libpq，密码不放在 pg_dump 命令行参数。

手动一致备份使用 `systemctl start xpulse-backup.service`，检查退出状态及目录中的 `COMPLETE`、`SHA256SUMS`。模板不备份 MASTER_KEY、登录 secret 或 env：将 `/etc/xpulse` 的受保护副本单独保存至既有秘密备份系统；没有原 MASTER_KEY，PG 中的上游凭据无法解密。将完整备份复制到独立主机或存储，不能只保留同机副本。

恢复前停止 API、Worker 并暂停 timer；先用 `sha256sum -c SHA256SUMS` 验证，然后将 `database.dump` 恢复到专属空数据库、将 `uploads.tar.gz` 恢复到空 uploads 目录并核对 xpulse 所有权。保留原 MASTER_KEY，使用与备份匹配的版本，再启动 API/Worker/Web。Redis 队列可从 PostgreSQL 重建，但不得在运行中的服务共享实例上执行 `FLUSHALL`。先在独立空库和目录演练恢复，再替换生产数据。
