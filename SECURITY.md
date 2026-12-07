# Security policy

## Supported code

Security fixes target the current default branch. Older snapshots and deployment-specific forks do not have a separate maintenance schedule. Keep the application, Node.js runtime, database, Redis, and dependencies updated in your deployment.

## Reporting a vulnerability

Use [GitHub private vulnerability reporting](https://github.com/ztbytd/x-pulse/security/advisories/new) to send a private report. Do not include an exploit or exposed credential in a public issue.

Include the affected commit/version, reproduction steps, impact, and a minimal sanitized proof of concept. Use disposable accounts and data. Omit live API keys, OAuth tokens, session cookies, passwords, personal account data, and database exports. If a credential has already been exposed, revoke or rotate it at its issuer before sharing details.

Reports are reviewed by the project maintainers.

## Deployment boundaries

X-Pulse is a self-hosted workspace for a single administrator and one active X account. It is not designed as a public multi-tenant service. Production deployments need explicit administrator credentials, HTTPS, a secure session secret, and a separately backed-up `MASTER_KEY`.

Store runtime secrets and business data outside the source repository. Keep the API, PostgreSQL, and Redis private; expose the authenticated Web entry point through the configured HTTPS proxy. API and Worker must share the expected database, Redis, media directory, and encryption key.

Provider usage can incur charges and publishing creates external posts. Use Mock mode and disposable storage for tests; verify permissions, endpoint trust, rates, and budgets before enabling live calls. The local budget ledger records configured estimates and does not reconcile supplier invoices automatically.

See [deployment](docs/deployment.md), [native deployment](deploy/native/README.md), and [OAuth configuration](docs/x-oauth2.md) for configuration details.
