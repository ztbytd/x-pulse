# Docker 生产部署

[English](deployment.md) | [简体中文](deployment.zh-CN.md)

仓库提供 API、独立 Worker、Next.js、PostgreSQL、Redis、Nginx、每日备份和可选证书续签服务。对外只开放 HTTP/HTTPS；数据库、Redis 和 API 不映射主机端口。先以 Mock 模式验收，再配置真实账号及核实费率。

## 配置

在仓库根目录复制 `.env.production.example` 为 `.env.production`，填写：

- `PUBLIC_HOST`：仅域名，例如 `xpulse.example.com`；`PUBLIC_ORIGIN`：完整 HTTPS 来源。
- `ALLOWED_WEB_ORIGINS`：与公开来源一致；保留 `COOKIE_SECURE=true`。
- `ADMIN_USERNAME`、`ADMIN_PASSWORD_HASH`：密码通过 `pnpm auth:hash` 从隐藏输入生成 bcrypt 哈希。密码 UTF-8 编码最多 72 字节。
- `SESSION_SECRET`、`ADMIN_TOKEN`：分别生成至少 32 字符的随机值；`MASTER_KEY` 为 32 随机字节的 64 位十六进制串。
- `POSTGRES_PASSWORD`：随机 URL 安全密码，仅字母、数字、下划线、连字符。
- `TLS_DIRECTORY`：主机上的绝对路径，内含 `fullchain.pem` 和 `privkey.pem`。

在 Compose 的 env 文件中，用单引号包裹 bcrypt 哈希，保留其中的 `$`，例如 `ADMIN_PASSWORD_HASH='$2b$10$…'`。不要将配置或密钥提交到仓库。主密钥需独立安全备份；丢失后不能解密已保存凭据。

`openssl rand -hex 32` 可生成主密钥、会话密钥或管理员 token。使用不同随机值，不要复用。

## 首次获取 HTTPS 证书

如果已有由外部系统管理的证书，将完整证书链与私钥放到 `TLS_DIRECTORY`，由该系统负责续期。更新文件后执行 `docker compose --env-file .env.production -f compose.production.yaml exec nginx nginx -s reload`。

如果使用本配置中的 Let's Encrypt 续签服务，首次签发也必须写入其 `letsencrypt` 命名卷。先将域名 DNS 指向主机、开放 80/443，创建 `TLS_DIRECTORY`，在 Nginx 尚未占用 80 端口时执行下面命令，替换域名和邮箱。签发会向 Let's Encrypt 提交域名和邮箱，并接受其服务条款。

```sh
docker compose --env-file .env.production -f compose.production.yaml run --rm --no-deps -p 80:80 --entrypoint certbot certbot certonly --standalone --cert-name xpulse.example.com -d xpulse.example.com --email you@example.com --agree-tos --no-eff-email
docker compose --env-file .env.production -f compose.production.yaml run --rm --no-deps --entrypoint /bin/sh certbot /opt/x-pulse/sync-certificate.sh
```

`--cert-name` 必须与 `PUBLIC_HOST` 一致。仅提供两份 PEM 文件不会建立 Certbot 的续签记录。已有 Let's Encrypt 存储需完整导入 `letsencrypt` 卷，包含 `live`、`archive` 和 `renewal`。

## 构建与启动

```sh
docker compose --env-file .env.production -f compose.production.yaml up -d --build --wait
docker compose --env-file .env.production -f compose.production.yaml ps
```

迁移容器先执行仓库中的版本化数据库迁移，成功后 API 才会启动。Worker 使用相同数据库、Redis、上传卷和配置。它负责排期执行、队列恢复、关键词巡检与自动发帖，必须持续运行。

启用本配置管理的证书续签：

```sh
docker compose --env-file .env.production -f compose.production.yaml --profile tls-renew up -d
docker compose --env-file .env.production -f compose.production.yaml run --rm --no-deps --entrypoint certbot certbot renew --dry-run --webroot -w /var/www/certbot
```

续签服务每 12 小时检查；Nginx 每小时校验并重新载入证书。HTTP 自动跳转 HTTPS。容器 JSON 日志每文件 10 MB，保留五份。

升级代码后再次运行 `up -d --build --wait`。Nginx 使用 Docker DNS，Web 容器地址改变后会自动重新解析。单机命名卷保留数据库、队列和图片；`down` 不删除数据。不要对生产项目使用 `down -v`。

## 启用真实调用

保持持久化模式与 HTTPS 鉴权配置，设置 `MOCK_MODE=false`。明确填写读取、趋势、文本、URL、图片上传、ALT 的单次费用估算。图片上传和 ALT 允许明确填写 `0`，前提是已核实账号费率。测试连接另需填写对应 `READ_CONNECTION_COST_MICROS`、`X_CONNECTION_COST_MICROS`。

凭据可从环境变量读取，也可登录设置页后通过 AES-256-GCM 加密保存。真实模式允许先启动工作台再填写凭据；缺少凭据时在收费调用之前拒绝操作。清除凭据会记录停用状态，环境变量中的旧凭据不会自动恢复。一次发布固定使用启动时的凭据快照；更新作用于后续发布。

Mock 与真实缓存、草稿、收藏、关键词、排期和发布任务隔离。预算账本为共享总上限，切换模式不会绕过已有预留。费用是按配置计出的保守估算，不代表上游账单；未知响应保留已尝试步骤的费用敞口。先进行一次小额读取和文本发布，核对上游控制台后再开启长期巡检。

## 备份与恢复

备份容器每天 UTC 02:00 执行压缩的 `pg_dump`，校验 gzip 后保留 14 天。手动备份：

```sh
docker compose --env-file .env.production -f compose.production.yaml exec backup /bin/sh /opt/x-pulse/backup.sh
docker compose --env-file .env.production -f compose.production.yaml exec backup ls -lh /backups
```

数据库备份位于 `backups` 命名卷。定期复制到异地主机，并单独备份 `uploads` 卷、TLS 及主密钥。只有数据库备份不能恢复图片文件。Redis AOF 用于队列持久化；数据库中的未终结排期可在队列丢失后重新投递。

恢复时先停止 API 与 Worker，再将备份导入一个新建的空数据库。Linux 主机示例（替换备份路径）：

```sh
gzip -t xpulse-YYYYMMDDTHHMMSSZ.sql.gz
gzip -dc xpulse-YYYYMMDDTHHMMSSZ.sql.gz | docker compose --env-file .env.production -f compose.production.yaml exec -T postgres sh -c 'exec psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

不要向已有业务数据的库直接导入。恢复后先用相同 `MASTER_KEY` 校验凭据、图片与排期，再恢复服务。结果未知的发布不自动重发，需先核对 X 账号记录。

## 故障检查

使用 `docker compose --env-file .env.production -f compose.production.yaml logs --tail=100 api worker web nginx backup` 查看近期日志。登录异常先核对公开来源、HTTPS 和 Secure Cookie；Worker 未执行时核对进程、Redis 和排期状态。生产配置不会回显原始上游错误或密钥。

隔离生产编排验收的命令和条件见 [测试与验证](testing.zh-CN.md)。部署后核对自己的域名、证书、网络、账号权限和实际供应商费用。
