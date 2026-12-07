# X OAuth 2.0 Configuration

English | [简体中文](x-oauth2.zh-CN.md)

New X applications use the OAuth 2.0 Authorization Code Flow with PKCE. X-Pulse stores the Client Secret on the server. Select **Web app, automated app or bot** as the application type.

## Example Application Settings

The example below uses `https://xpulse.example.com/x-pulse/`. Replace the domain and path with your own deployment address.

| X developer console field | Value |
| --- | --- |
| App permissions | Read and write; permissions for new applications are actually determined by OAuth 2.0 scopes |
| Request email from users | Off |
| Type of app | Web app, automated app or bot |
| Callback URI / redirect URL | `https://xpulse.example.com/x-pulse/oauth/x/callback` |
| Website URL | `https://xpulse.example.com/x-pulse/` |

After saving the authentication settings in the [X developer console](https://console.x.com/), obtain the OAuth 2.0 **Client ID** and **Client Secret** from **Keys and Tokens**. Sign in to your X-Pulse settings, enter both values in the OAuth 2.0 section, save them, and click **Connect X account**. Confirm the account and permissions on the X page, then return to settings. Keep keys in protected deployment configuration or encrypted settings; do not commit them to the repository.

The system requests `tweet.read tweet.write users.read offline.access media.write` for reading and publishing posts, user context, authorization renewal, and image uploads. The authorization endpoints do not automatically read account information or publish posts. Whether live publishing occurs is still determined by the server's `MOCK_MODE` and budget configuration.

## Deployment Configuration

The API and Worker share the following environment variables, the same PostgreSQL and Redis instances, and a fixed master key:

```ini
MASTER_KEY=<64位十六进制主密钥>
X_OAUTH2_REDIRECT_URI=https://xpulse.example.com/x-pulse/oauth/x/callback
```

`MASTER_KEY` above is a placeholder for a 64-character hexadecimal master key.

The callback address must match the value registered in the X console exactly, including the `/x-pulse` prefix. When changing the domain or prefix, update both the server configuration and the X console. Use the corresponding root-path or local callback only for a root-path deployment or local development.

The Client Secret, Access Token, and Refresh Token are encrypted and saved as separate records in the existing `system_settings` table; no new table is required. PKCE uses S256. Temporary authorization state is bound to the administrator session and can be consumed only once. Token renewal uses a shared Redis lock to prevent duplicate exchanges of rotating tokens when the API and Worker need renewal simultaneously.

Replacing the Client ID/Secret requires authorization again. Disconnecting clears the local OAuth 2.0 configuration and tokens. After OAuth 2.0 has been selected, clearing it or letting it become invalid does not automatically enable old OAuth 1.0a credentials. To revoke authorization on X itself, use X's connected-app management.

## Validation Scope

Automated tests use an injected X authorization service and cover authorization-code exchange, state expiration/replay/session binding, refresh rotation and concurrency, insufficient permissions, invalid authorization, and error redaction. The administrator must complete real account authorization on the X page. Live publishing integration requires separately configured, verified rates and a budget.

References: [OAuth 2.0 application settings and permissions](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code), [User authorization flow](https://docs.x.com/fundamentals/authentication/oauth-2-0/user-access-token).

## Server Outbound Networking

Live authorization-code exchange, token renewal, and publishing require the server to reach `api.x.com:443` and `x.com:443`. The administrator's browser being able to open X does not establish server connectivity. If connections time out, check DNS, TLS, and outbound networking on the target host first.

If you use a Node version that supports environment proxies for native fetch, and have a trusted, reachable HTTP/HTTPS proxy, add the following to the API/Worker's protected environment file, then restart both:

```ini
NODE_USE_ENV_PROXY=1
HTTPS_PROXY=http://<可信代理主机>:<端口>
NO_PROXY=localhost,127.0.0.1,::1
```

The placeholders `<可信代理主机>` and `<端口>` mean the trusted proxy host and port.

You must supply an actual proxy address; these switches do not create a network exit. A SOCKS address cannot be substituted directly into this configuration. Set the environment variables before systemd starts Node, and retain local services such as the database and Redis in `NO_PROXY`.

References: [Node built-in proxy support](https://nodejs.org/download/release/v24.21.0/docs/api/http.html#built-in-proxy-support), [NODE_USE_ENV_PROXY](https://nodejs.org/download/release/v24.21.0/docs/api/cli.html#node_use_env_proxy1).
