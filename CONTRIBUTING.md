# Contributing to X-Pulse

Issues and pull requests are welcome. For a larger change, describe the problem and intended behavior in an issue first so the implementation can fit the existing single-administrator workspace.

## Development setup

Use Node.js >= 22.13 (Node 24 is used in CI) and pnpm 11.25. Start with the [README](README.md) and copy `.env.example` to `.env`. Keep `MOCK_MODE=true` during development. PostgreSQL and Redis are required for persistent-mode integration tests, not for the basic in-memory workspace.

```sh
pnpm install --frozen-lockfile
pnpm db:generate
pnpm dev
```

The [testing guide](docs/testing.md) documents database setup, browser installation, isolated test ports, persistent smoke tests, and the separate subpath build.

## Checks for a pull request

Run the checks relevant to the change. For application changes, the baseline is:

```sh
pnpm typecheck
pnpm test
pnpm build:web
```

Changes to persistence, queues, publishing, credentials, or budgets should also run `pnpm test:integration` against disposable PostgreSQL/Redis instances. UI changes should run `pnpm test:e2e`; routing, cookies, assets, and deployment-prefix changes should also run `pnpm test:subpath` after rebuilding with `/x-pulse` as described in the testing guide. Run `pnpm smoke` for HTTP or startup changes. A documentation-only change generally needs command/link review rather than application tests.

Tests use synthetic content and injected upstream clients. Do not supply personal X credentials or real paid AI/search keys to the test suite, and do not publish posts as part of automated verification.

## Change guidelines

- Explain the user-visible problem, resulting behavior, and validation in the pull request.
- Keep API input validation, error masking, authorization, and existing idempotency behavior intact.
- Keep provider calls behind the gateway and shared budget flow. Unknown external write results must not be retried automatically.
- Add or update relevant tests for changed behavior and cover shared UI text in all supported locales.
- Commit versioned Prisma migrations with database changes; preserve existing records during upgrades.
- Use the lockfile for dependency changes. Avoid unrelated formatting or generated build output.

## Data and security

Never commit `.env` files, tokens, Client Secrets, private keys, administrator access files, database dumps, uploads, or production logs. Example credentials must be clearly synthetic. Use sanitized fixtures and remove personal account data from screenshots and issue attachments. The `.gitignore` file is a guardrail; review the staged diff before committing.

Report vulnerabilities through the private channel described in [SECURITY.md](SECURITY.md). Public issues are suitable for ordinary bugs; include reproduction steps, the commit/version, environment, and redacted logs.

Contributions are provided under the repository's [MIT license](LICENSE).
