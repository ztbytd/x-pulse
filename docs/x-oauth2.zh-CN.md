# X OAuth 2.0 配置

[English](x-oauth2.md) | 简体中文

新建 X 应用使用 OAuth 2.0 Authorization Code Flow with PKCE。X-Pulse 的服务端保存 Client Secret，应用类型选择 **Web app, automated app or bot**。

## 应用配置示例

以下使用 `https://xpulse.example.com/x-pulse/`。将域名及路径替换为自己的部署地址。

| X 开发者控制台字段 | 填写内容 |
| --- | --- |
| App permissions | Read and write；新应用实际由 OAuth 2.0 scope 决定权限 |
| Request email from users | 关闭 |
| Type of app | Web app, automated app or bot |
| Callback URI / redirect URL | `https://xpulse.example.com/x-pulse/oauth/x/callback` |
| Website URL | `https://xpulse.example.com/x-pulse/` |

在 [X 开发者控制台](https://console.x.com/) 保存认证设置后，在 **Keys and Tokens** 获取 OAuth 2.0 的 **Client ID** 和 **Client Secret**。登录自己的 X-Pulse 系统设置，将两项填入 OAuth 2.0 区域并保存，再点击 **连接 X 账号**。在 X 页面确认账号和权限，完成后返回设置页。密钥保存在受保护的部署配置或加密设置中，不要提交到仓库。

系统申请 `tweet.read tweet.write users.read offline.access media.write`，分别用于帖子读取与发布、用户上下文、授权续期和图片上传。授权接口不自动读取账号信息或发帖。是否执行真实发布仍由服务端 `MOCK_MODE` 和预算配置决定。

## 部署配置

API、Worker 共用以下环境变量，并使用同一 PostgreSQL、Redis 和固定主密钥：

```ini
MASTER_KEY=<64位十六进制主密钥>
X_OAUTH2_REDIRECT_URI=https://xpulse.example.com/x-pulse/oauth/x/callback
```

回调地址与 X 控制台登记值必须逐字一致，包括 `/x-pulse` 前缀。更换域名或前缀时，同时修改服务端配置和 X 控制台。只有根路径或本地开发时，才使用对应的根路径或本地回调。

Client Secret、Access Token 和 Refresh Token 加密保存在现有 `system_settings` 表的独立记录中，无需新增表。PKCE 使用 S256；临时授权状态绑定管理员会话且只能消费一次。令牌续期使用共享 Redis 锁，API 与 Worker 同时需要续期时避免重复兑换轮换令牌。

替换 Client ID/Secret 后需要重新授权；断开连接会清除本地 OAuth 2.0 配置和令牌。已选择 OAuth 2.0 后，清除或失效不会自动启用旧 OAuth 1.0a 凭据。需要在 X 端撤销授权时，通过 X 的已连接应用管理操作。

## 验证范围

自动化测试使用注入的 X 授权服务，覆盖授权码兑换、state 过期/重放/会话绑定、刷新轮换与并发、权限不足、授权失效和错误脱敏。正式账号授权需由管理员在 X 页面完成；真实发帖联调需另行配置已核实的费率和预算。

参考：[OAuth 2.0 应用配置与权限](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code)、[用户授权流程](https://docs.x.com/fundamentals/authentication/oauth-2-0/user-access-token)。

## 服务器出站网络

真实授权码兑换、令牌续期和发布需要服务器能够访问 `api.x.com:443` 和 `x.com:443`。管理员浏览器能打开 X 页面不能代替服务端连接。连接超时时，先检查目标主机的 DNS、TLS 与出站网络。

使用支持原生 fetch 环境代理的 Node 版本，并有可信、可达的 HTTP/HTTPS 代理时，可将以下内容加入 API/Worker 的受保护环境文件，然后重启二者：

```ini
NODE_USE_ENV_PROXY=1
HTTPS_PROXY=http://<可信代理主机>:<端口>
NO_PROXY=localhost,127.0.0.1,::1
```

代理地址需要实际提供；这些开关不会创建网络出口。SOCKS 地址不能直接代入该配置。环境变量应在 systemd 启动 Node 前设置，数据库和 Redis 等本地服务保留在 `NO_PROXY` 中。

依据：[Node 内置代理支持](https://nodejs.org/download/release/v24.21.0/docs/api/http.html#built-in-proxy-support)、[NODE_USE_ENV_PROXY](https://nodejs.org/download/release/v24.21.0/docs/api/cli.html#node_use_env_proxy1)。
