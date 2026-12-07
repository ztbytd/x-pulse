# 共用 Caddy 的阿里云部署

[English](aliyun-deployment.md) | [简体中文](aliyun-deployment.zh-CN.md)

本文以 `https://xpulse.example.com/x-pulse/` 为示例，说明如何把 X-Pulse 接入已有 Caddy 和 PostgreSQL 的 Ubuntu 主机。域名、端口与目录均为部署示例，需按自己的环境分配。完整 systemd、备份和权限配置见 [原生部署模板](../deploy/native/README.zh-CN.md)；独立 Docker 部署见 [Docker 部署说明](deployment.zh-CN.md)。

## 资源规划

| 组件 | 示例分配 |
| --- | --- |
| HTTPS | 共用 Caddy，保留 `/x-pulse` 前缀 |
| Web / API | `127.0.0.1:3210` / `127.0.0.1:4210` |
| Redis | 独立 Redis 7 实例，`127.0.0.1:6381`，密码认证和 AOF |
| PostgreSQL | 独立 `xpulse` 数据库及非超级用户角色 |
| 程序 | `/opt/xpulse/releases/<Git提交号>`，`/opt/xpulse/current` 指向现行版本 |
| 配置 / 数据 | `/etc/xpulse` / `/var/lib/xpulse` |
| 后台服务 | `xpulse-api`、`xpulse-worker`、`xpulse-web`、`xpulse-redis` |
| 备份 | `xpulse-backup.timer`；模板按服务器本地时间每日 03:20 后随机十分钟内执行，保留十四天 |

首次接入先检查已有端口、数据库连接数和内存余量。为应用创建独立系统用户和目录，按模板配置登录、会话、主密钥与 HTTPS 来源。先使用持久化 Mock 模式检查业务流程，再接入真实服务。

Caddy 在现有站点块中导入 [xpulse.caddy](../deploy/native/xpulse.caddy)，仅反代 Web；保留完整路径前缀。API、PostgreSQL 和 Redis 只监听私有地址。新增路由前保存并校验配置，再 reload Caddy。

## 发版

1. 对同一提交完成 [测试流程](testing.zh-CN.md)。根路径浏览器测试与 `/x-pulse` 子路径测试需要分别构建，不能同时写入同一个 `.next` 目录。
2. 保持工作区干净，运行 `node scripts/package-native.mjs <本地输出目录>`。该脚本通过 Docker 构建 Linux 发布包，默认路径为 `/x-pulse`，输出压缩包、SHA-256 和完整提交身份。
3. 通过自己的受保护 SSH 通道上传到 `/opt/xpulse/incoming`，核对 SHA-256，再解压到新的提交目录。配置、主密钥和媒体保留在程序目录之外。
4. 暂停备份 timer 并确认备份任务结束，停止本应用写入服务。执行一致备份和兼容迁移后，原子切换 `current`，启动并检查各服务，然后恢复 timer。详细顺序见原生部署模板。
5. 从公网读取 `/x-pulse/release.json`，核对完整提交号和 `sourceDirty=false`；检查登录、六个业务页、深层刷新、图片预览、草稿、排期与退出，同时检查主机上原有应用的入口。

`/health` 仅表示 API 进程存活。上线验收还需要实际业务请求、Worker 状态、日志及数据库/Redis 连通性检查。GitHub 推送和服务器发版是两个独立步骤。

## 真实服务与网络

真实授权、发布、AI 生成和检索均由服务器发起。部署主机需要访问所配置供应商；管理员浏览器可以访问 X，并不代表服务器也可以访问。配置步骤见 [OAuth 2.0 说明](x-oauth2.zh-CN.md) 和 [自动发帖说明](automation.zh-CN.md)。

将账号凭据存入受保护的环境文件或应用加密设置；不要提交运行配置、初始密码、备份、业务数据或部署日志。主密钥需独立备份，丢失后无法解密已有凭据。

## 回退

更新前记录 `readlink -f /opt/xpulse/current`。确认旧版本兼容当前数据库后，将本应用 `current` 切回原版本，重启 API、Worker 和 Web。图片、配置和发布后的业务数据保留；代码回退不覆盖数据库。

首次接入失败时移除本应用的 Caddy 导入并恢复此前配置，再校验和 reload。数据库恢复先在独立空库演练，再确定正式切换方案。
