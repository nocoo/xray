# X-Ray

Tenant-scoped watchlists, channels, and content ingestion: React/Vite (`packages/ui`), Hono Worker/D1 (`packages/worker`), pure DTOs (`packages/shared`) in a Bun 1.5 workspace monorepo.
Docs: [README](README.md) · [Index](docs/README.md) · [Charter](docs/01-rewrite-charter.md) · [Arch](docs/02-architecture.md) · [Envs](docs/12-local-environments.md) · [Retrospective](Retrospective.md)

## Commands & Pitfalls

- Dev: `bun run dev` (`https://xray.dev.hexly.ai` -> `:7007`, Demo/E2E/Prod); stop Demo before `bun run env:db -- init --mode demo`.
- Build & checks: run `bun run build:shared && bun run build` before `preview` or isolated tests; prod secret names live in [.env.example](.env.example).
- Worker & `cf` CLI (`1.4.0`): configured via [cloudflare.config.ts](packages/worker/cloudflare.config.ts) + [vite.config.mts](packages/worker/vite.config.mts); in `packages/worker` use `cf dev`, `cf workers types` (`cf:typegen`), `cf build` (Build Output v1 at `.cloudflare/output/v1/workers/default/`), `cf deploy --prebuilt --dry-run` (`deploy:check`), and D1 UUID migrations `cf d1 migrations apply af2cbf2a-da14-4fd1-ab45-0f996ef09437 --dir packages/worker/migrations`. B1 uploads `packages/worker/.cloudflare/output` (`cf-output`).
- Isolated Worker/E2E: unset `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, and `CF_API_TOKEN` before `bun run test:l2` and `bun run test:l3`.
- E2E harness: `bun run test:l3` runs `scripts/test-l3.ts` (isolated stack + fixture JWTs); unmanaged Playwright or inherited CF prod creds fail.
- Release: `bun run release` needs `gh` auth + green exact-SHA CI.

## Invariants

- Hosts: `xray.hexly.ai` requires CF Access; `xray-ingest.worker.hexly.ai` allows only `/api/live`, `/api/v1/ingest/*`, `/api/v1/query*`, and `/api/v1/admin/*` (no retired staging hosts). For `/api/live` and monitoring setup, use `system1-live`.
- Tenant & auth: derive `user_id` from verified auth, never client fields; keep Access `iss`/`sub` binding and Origin checks, failing closed on conflict.
- No auth bypass: Demo/E2E verify signed fixture JWTs; local JWKS, presentation time, and `XRAY_EXTERNAL` require `ENVIRONMENT=development|test`.
- Secrets & tokens: unified orthogonal tokens (`/api/tokens`, `scopes` × `resourceScope` across `query`, `watchlist`, `channel`, `admin` groups) show plaintext once (hashes stored); Site Admin scopes (`/api/v1/admin/*`) apply account-wide and Bearer can never manage tokens or zhe.to secrets; encrypt zhe.to webhooks with AES-256-GCM + tenant/field AAD; local Magpie keys stay in browser `localStorage` only.
- Ingest & AI: ingest validates, dedupes, and logs without triggering AI; Worker is passive storage for prompts (`GET/PATCH /api/settings`) and idempotent batch translation writes (`PUT /api/watchlists/:id/translations`); translation runs client-side in `packages/ui/src/translator/` via AI SDK `ToolLoopAgent` against local Magpie (`http://127.0.0.1:3425`, default `group/fast`).
- Channels: scoped tokens (`articles:read|write|update|delete` via `/api/tokens`, shortcut from `/channels/:id/settings`), scoped producer + browser CRUD (including `GET /api/channels/:id` and `GET /api/v1/admin/channels/:id`), dedupe `(channel_id, external_id)`, HTTPS images only ([11](docs/11-channels.md)).
- Read & previews: D1 read state defaults unread (glowing dots, no counts; browser-only); link previews are browser-only, public HTTPS HTML, tenant-verified.
- Query tokens: `query:read` content read-only (updates `last_used_at_ms` telemetry only); 1 `watchlistId` or `channelId`, `resourceScope` grants, context-bound HMAC cursors ([16](docs/16-query-tokens.md)).
- UI & Basalt: use `PageHeader`, dialogs, tag Popover, `TagBadge` (6-color hash), `--basalt-bright` (`LayerCard.Well`) for reading; tags sit below title.
- Mobile: doc scroll, edge-to-edge island, sticky `AppHeader`, 44px targets, `viewport-fit=cover` safe areas ([14](docs/14-immersive-mobile-reading.md)).
- Packages: `@xray/shared` pure, `@xray/ui` ViewModels zero-DOM, `@xray/worker` no React; root manifests use bare SemVer (`v` display prefix).
- Release & CD: authorize via `bun run release` on `main`; `pipeline.yml` owns `D1`–`D5` Worker deploy/migrations ([07](docs/07-implementation-plan.md)).

## Quality Exceptions

Follows `system1-quality` ([quality-slots.yml](.github/workflows/quality-slots.yml), invoked by `pipeline.yml`; `quality / Z1: Gate` required on `main`).

- `L1 Unit`: aggregate `>=90%` lines and functions via `bun test --coverage` + `base-ci` `lcov_gate.ts` (`scripts/check-coverage.sh`, Views + `packages/ui/dev/**` excluded), plus `bun run test:release`. Bun LCOV omits `BRF/BRH` branch records and ignores `/* v8 ignore */` comments (such as `packages/worker/src/routes/media-proxy.ts`).
- `S2 Lint` gaps (vs Biome): `bun lint` lacks `css/*`, `html/*`, `performance/noDelete`, and `security/noSecrets` (covered by G1 `gitleaks`).
- `L2 Runtime` & `P1 Package`: `N/A` (Worker covered by L3/L4, not published to npm); physical iPhone Safari checks are `manual`.
- Local hooks: run `git config core.hooksPath .githooks` to activate `.githooks/`; pre-commit `G1` skips if `gitleaks` is absent, and pre-push scans history serially.

## Resources & Isolation

State lives under `packages/worker/.cloudflare/environments/` ([Fixtures](docs/13-environment-fixtures.md)).

| Lane | Endpoint / State                               | Boundary                                              |
| ---- | ---------------------------------------------- | ----------------------------------------------------- |
| Demo | `xray.dev.hexly.ai` (`:7007`), `demo/`         | Persistent D1; keep stack & retired legacy state      |
| E2E  | Dynamic ports, `e2e-*`                         | Disposable; `owner.json` + `_test_marker`; auto locks |
| Prod | `xray.hexly.ai`, `xray-ingest.worker.hexly.ai` | Real Access/Bearer; never test target; auth writes    |
