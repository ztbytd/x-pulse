# 共用 Caddy 的阿里云部署

目标入口为 `https://112.74.52.169/x-pulse/`，先运行持久化 Mock。它使用独立管理员登录，演示入口在公网关闭；不会调用真实 X 或 TwitterAPI.io。GitHub Actions 不作为这条发布流程的前置条件。

当前线上全栈版本为 `18995e3fbca3606e3278defc24c88aa4bc034f4e`，新增 X OAuth 2.0 授权、PKCE 回调和自动令牌续期。[公网版本清单](https://112.74.52.169/x-pulse/release.json) 返回该提交、`sourceDirty=false` 和 `/x-pulse` 基址。Linux 完整归档 SHA-256 为 `1027d8ae28d4befe8001e82f3731ef823a463a4f7c98ad43193593aefbfc04ac`，上传前后匹配。

2026-12-07 本次发布前执行一致备份，保留原 MASTER_KEY、管理员登录、数据库和图片。无需数据库迁移；仅为 API/Worker 增加 `X_OAUTH2_REDIRECT_URI=https://112.74.52.169/x-pulse/oauth/x/callback`。四个应用服务与备份 timer 均为 active，新进程自动重启次数为零。13 项公网验收通过，原 TwitterAPI.io 加密 Key、Mock 模式和 `/quiz/`、`/wordtrail/` 均已核对。桌面、手机设置页检查通过。

真实 X 授权尚未执行：服务器直接连接 `api.x.com:443` 与 `x.com:443` 均超时，且没有已配置的出站代理。配置 Client ID/Secret 后，仍需先解决这一网络条件才能在服务器兑换用户令牌。配置步骤见 [OAuth 2.0 说明](x-oauth2.md)。

上一版前端为 `a980f752d962aee1b905ea94973abbc4b6efc7ae`，包含自绘 Logo、同形 favicon 和装饰文案精简；前端增量归档 SHA-256 为 `26a9c6a14f11c0102a392037a26f0200c16a6ef5ab794c35d92e2b70a35efb38`，保留该目录供回退。

2026-12-06 首次上线的基础版本为 `4eb5424308753864ea8c907b2139557150349bd7`，完整归档 SHA-256 为 `9ba13c0980f5bed099838f64f83f3fbef26ada3525eaf12af5b20121055e7e27`，上传前后匹配。

公网 11 项验收通过：非演示管理员登录、Secure/HttpOnly/Lax 子路径 Cookie、版本身份、跨站请求拒绝、五页与深层刷新、图片解码及 ALT/草稿、幂等图文发布、自建专题、排期完成及延迟复核唯一性、资源路径、退出撤销。测试均为 Mock，无真实上游费用。

已实际执行一致备份，校验数据库、图片、manifest 的 SHA-256；数据库成功还原到独立测试库，恢复出两条发布任务、一条排期及对应图片文件，测试库随后删除。备份后 API/Worker 自动恢复，公网重新登录核对草稿、已发布任务、完成排期与零费用账本通过。原有 `/quiz/`、`/wordtrail/` 版本清单正常。

验收结束时四个服务均为 active、自动重启次数为零，主机可用内存约 630 MiB。备份保留在本机专属目录，主密钥与异地备份的保存方式按下文运维说明执行。

| 组件 | 分配 |
| --- | --- |
| HTTPS | 共用已有 Caddy，保留 `/x-pulse` 前缀 |
| Web / API | `127.0.0.1:3210` / `127.0.0.1:4210` |
| Redis | 私有 Redis 7.4，`127.0.0.1:6381`，独立密码与 AOF |
| PostgreSQL | 既有 PG 16 内独立 `xpulse` 库、非超级用户角色；每进程连接池最多 4 个 |
| 程序 | `/opt/xpulse/releases/<Git提交号>`，`/opt/xpulse/current` 指向现行版本 |
| 配置 / 数据 | `/etc/xpulse` / `/var/lib/xpulse` |
| 后台服务 | `xpulse-api`、`xpulse-worker`、`xpulse-web`、`xpulse-redis` |
| 备份 | `xpulse-backup.timer`，每日主机本地时间 03:20 后随机十分钟内执行，保留十四天 |

具体模板和备份的短维护窗口见 [原生部署说明](../deploy/native/README.md)。Redis 来自官方 `redis:7-bookworm` 镜像的私有二进制，不安装或停用主机默认 Redis。Node 24 复制到应用自己的运行时目录；既有应用的运行时和发布目录保持独立。

## 发版

1. 对同一提交执行类型、单元、数据库与浏览器验证。根路径用 `pnpm test:e2e`；`/x-pulse` 构建后用 `pnpm test:subpath`。两种构建不可同时写入同一个 `.next` 目录。
2. 保持工作区干净，运行 `node scripts/package-native.mjs <本地输出目录>`，默认构建路径为 `/x-pulse`。它输出包含 Linux 运行依赖的压缩包、SHA-256 和完整提交身份。
3. 上传到 `/opt/xpulse/incoming`，验证 SHA-256 后解压到新版本目录。配置和图片不得打包在程序内，升级保留 `/etc/xpulse` 与 `/var/lib/xpulse`。
4. 先备份并停止本应用的写入服务，执行兼容迁移，再原子切换 `current`，启动和检查四个独立服务；首建时先直连验证，再接 Caddy。
5. 从公网读取 `/x-pulse/release.json`，确认完整提交号和 `sourceDirty=false`，执行登录、五页导航和深层刷新、图文、草稿、排期及退出验收，并检查 `/quiz/`、`/wordtrail/` 原有入口。

首次部署会生成随机管理员密码，保存在主机 `/etc/xpulse/initial-access.json`，权限 `0600`，由部署时的受保护通道交给管理员。运行配置不会写入 Git。设置真实凭据及关闭 Mock 属于后续联调，应先核实价格与权限。

## 回退

记录更新前的 `readlink -f /opt/xpulse/current`。仅在旧版本兼容现有数据库时，将本应用 `current` 切回原版本并重启 API、Worker 和 Web。图片、配置和上线后的业务数据保留，不通过覆盖数据库回退代码。

Caddy 新增导入前保存原配置，校验成功后才 reload。首次接入失败时移除本应用的导入并恢复原配置，不替换整个站点的其他路由。数据库恢复先在独立空库演练，再确定正式切换方案。
