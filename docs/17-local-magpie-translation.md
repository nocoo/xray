# 17 · Local Magpie Agentic Translation Redesign

## 1. Goal & Non-Goals

Replace X-Ray's cloud-side LLM execution (`ai_configs`, Worker `ai-client.ts`, and the 25s/5min `pending` translation state machine) with a **passive cloud storage layer** and a **decoupled browser-side translation engine** powered by local **Magpie** (`http://127.0.0.1:3425`) and the **Vercel AI SDK**.

### Locked Decisions

1. **Extreme subtraction first**: Remove all legacy cloud AI execution, secrets storage, and legacy page translation UI in Phase 1 (passing L1/L2/L3 + CI aggregate coverage threshold) before adding the new architecture back.
2. **Passive cloud Worker**: Worker makes zero LLM calls, stores zero AI API keys, and maintains zero translation locking state machine. Cloud only persists:
   - User-authored prompts (`ai.translationPrompt`, `ai.summaryPrompt`) in D1 `settings` (migrated verbatim from `ai_configs` before dropping `ai_configs`).
   - Optimistically versioned, idempotent batch translations via `PUT /api/watchlists/:id/translations`.
3. **Browser-side AI SDK engine**: Use `ai@7.1.23` (`ToolLoopAgent`, `tool`, `isStepCount`, `toolCallConcurrency: 1`) + `@ai-sdk/openai-compatible@3.0.112` + `zod@^4.1.8` inside `packages/ui/src/translator/` (zero React, zero DOM globals, zero Worker server bundle impact).
4. **Auto-translate scope**: When a watchlist has `translateEnabled = true`, auto-translate runs on both initial `load()` and infinite-scroll `loadMore()` for untranslated items only (`translatedText == null`), and silently skips when local Magpie credentials are absent on the device.
5. **Re-translate UX**: Already-translated items are skipped by auto/batch translation. Clicking a translated card's footer icon toggles Original / Translated (`ArrowLeftRight`). Explicit **Re-translate** lives in the card `⋯` menu and the Detail Dialog header bar; it forces re-translation, updates the UI live, and overwrites D1 through the serialized flusher.
6. **Local-first delivery**: Keep all commits on local `main` (no push, no release) until full local verification and dev-environment sign-off by the owner.

---

## 2. Diagnosis of Legacy Auto-Translate Bugs

Audit of the shipped pipeline identified seven root causes behind unreliable auto-translate:

1. **25s Worker deadline vs. serial 1–2 LLM calls per post** (`packages/worker/src/repos/translate.ts:5,245`, `packages/worker/src/lib/ai-client.ts:169-186`): Auto-translate requested `limit: 20`; each post ran sequentially and made 2 calls when `summaryPrompt` was set, aborting after 2–4 posts.
2. **Single-shot trigger & pagination gap** (`packages/ui/src/viewmodels/watchlist-detail-vm.ts:446,547-568`): Only initial `load()` fired `vm.translate()` once; timed-out remainders were never resumed, and `loadMore()` never auto-translated.
3. **Silent no-op on card click while `pending`** (`packages/ui/src/components/cards/post-card-shell.tsx:76`): Batch claim locked 20 rows as `ai_status = 'pending'`; manual card click received `pending` and returned silently.
4. **5-minute stale `pending` lock** (`packages/worker/src/repos/translate.ts:6,51`): Interrupted worker runs left rows locked until `STALE_PENDING_MS` expired.
5. **Filter/screen mismatch** (`watchlist-detail-vm.ts:575`, `repos/translate.ts:127-136`): Batch translate sent `{ limit: 20 }` without `item_ids`, always selecting the newest 20 DB rows regardless of active filters and repeatedly retrying top `failed` items.
6. **No incremental progress**: UI waited for the entire 25s request and then re-fetched watchlist, members, and 50 items via `vm.load({ silent: true })`.
7. **Missing fxtwitter quote translation & state sync** (`repos/translate.ts:23-44`, `tweet-card.tsx:120-137`, `watchlist-detail-vm.ts:522-539`, `link-preview-card.tsx:28`): `referencedCardText()` ignored `preview_json.post`; `hasRichPreview()` ignored `preview.post`-only payloads so they never propagated to the VM; `TweetCard` did not apply `quotedTranslatedText` to `loadedPreview.post`; `onItemTranslated` did not update in-memory `aiStatus` or clear `translationError`.

---

## 3. Verified Local Magpie Contract

Verified live against `http://127.0.0.1:3425`:

- **CORS + Private Network Access (PNA)**: `https://xray.hexly.ai` and `https://xray.dev.hexly.ai` are whitelisted in Magpie. Preflight `OPTIONS /v1/models` and `OPTIONS /v1/chat/completions` (including `content-type, authorization, user-agent`) return `204` with `Access-Control-Allow-Origin`, `Access-Control-Allow-Methods: GET, POST, OPTIONS`, `Access-Control-Allow-Headers`, and `Access-Control-Allow-Private-Network: true`.
- **Auth**: Cross-origin browser requests require a Magpie Gateway Key via `Authorization: Bearer <key>`. Missing/invalid key returns `401`; non-whitelisted origin returns `403`. Browsers opaque-fail CORS-blocked responses as `TypeError` network errors, so error messaging explains both gateway reachability and Magpie CORS whitelist.
- **Model groups**: `GET /v1/models` returns OpenAI model list including `group/*` entries (`group/fast`, `group/steering`, `group/reviewing`, `group/coding`, `group/workflow`, `group/bot`, `group/bot-medium`, `group/bot-high`). Default is `group/fast`.
- **Tool calling**: `POST /v1/chat/completions` with `model: "group/fast"`, `tools`, `tool_choice: "auto"`, and multi-turn `role: "tool"` messages verified returning standard OpenAI `tool_calls`.

---

## 4. Phased Implementation Plan

### Common Phase Verification Gate

Every phase runs and verifies:
1. `bun run build:shared && bun run check && bun run test`
2. `bun run test:coverage` **plus** explicit aggregate LCOV check matching CI (`quality-slots.yml`: `>= 90%` lines and `>= 90%` functions over `coverage/lcov.info` with the same exclusions as CI).
3. `bun run build` followed by checking `packages/worker/static/.gitkeep` is preserved (`git checkout -- packages/worker/static/.gitkeep` if Vite cleared it).
4. Isolated L2/L3 tests always explicitly `unset CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID CF_API_TOKEN`.

---

### Phase 1 · Extreme Subtraction (`refactor: remove legacy cloud ai and translation`)

Strip all legacy cloud AI execution, secret storage, and page translation code so the repo returns to a zero-AI baseline with green tests, while verbatim-migrating user-authored prompts before dropping `ai_configs`.

- **Worker**:
  - Extract generic helpers (`isLocalHostName`, `isPrivateIpv4`, `readStreamBounded`, `readResponseBounded`) from `packages/worker/src/lib/ai-endpoint.ts` to `packages/worker/src/lib/net.ts` (with unit tests in `packages/worker/src/lib/net.test.ts`); update imports in `http.ts`, `link-preview.ts`, and `link-preview-url.ts`.
  - Delete `routes/ai.ts`, `routes/ai-test.test.ts`, `routes/translate.ts`, `repos/ai-configs.ts`, `repos/ai-configs.test.ts`, `repos/translate.ts`, `repos/translate.test.ts`, `repos/translate-concurrency.test.ts`, `repos/translate-summary.test.ts`, `lib/ai-client.ts`, `lib/ai-client.test.ts`, `lib/ai-endpoint.ts`, `lib/ai-endpoint.test.ts`.
  - Add migration `packages/worker/migrations/0011_drop_ai_configs.sql` migrating non-whitespace prompts **verbatim** (preserving raw prompt text without mutating leading/trailing whitespace) into `settings` **before** dropping `ai_configs` (never migrating API keys, provider, model, or `base_url`, and never overwriting pre-existing target rows):
    ```sql
    INSERT OR IGNORE INTO settings (user_id, key, value, updated_at_ms)
    SELECT user_id, 'ai.translationPrompt', translation_prompt, updated_at_ms
    FROM ai_configs
    WHERE translation_prompt IS NOT NULL
      AND trim(replace(replace(replace(translation_prompt, char(9), ' '), char(10), ' '), char(13), ' ')) <> '';

    INSERT OR IGNORE INTO settings (user_id, key, value, updated_at_ms)
    SELECT user_id, 'ai.summaryPrompt', summary_prompt, updated_at_ms
    FROM ai_configs
    WHERE summary_prompt IS NOT NULL
      AND trim(replace(replace(replace(summary_prompt, char(9), ' '), char(10), ' '), char(13), ' ')) <> '';

    DROP TABLE IF EXISTS ai_configs;
    ```
  - Make local migration execution atomic in `packages/worker/dev/local-runtime.ts`: execute all SQL statements of a single migration file **plus** its `INSERT INTO d1_migrations (name) VALUES (?)` inside one `db.batch(...)` transaction so a mid-migration failure/crash rolls back cleanly instead of stranding DDL half-applied. Add a Miniflare rollback-and-retry test covering a failing multi-statement migration containing DDL.
  - Add a real upgrade migration test (`packages/worker/src/test/migration-0011.test.ts`) using existing `createSqliteD1({ migrate: false })` (`packages/worker/src/test/sqlite-d1.ts:25`), applying sorted real migration files `0000` through `0010` (starting at `0000_users.sql`!), seeding multi-tenant `ai_configs` (null, space/tab/newline-only blank, leading/trailing spaces, custom prompts, pre-existing target `settings` row, and `>4000`-char legacy prompt), applying `0011`, and verifying exact verbatim preservation + `ai_configs` removal.
  - Preserve existing prod data columns (`items.translated_text`, `items.quoted_translated_text`, `items.summary_text`, `watchlists.translate_enabled`) and keep `secrets-crypto.ts` (used by `zheto`).
  - Simplify `packages/worker/src/repos/dashboard.ts` `pendingAi` query to `w.translate_enabled = 1 AND i.translated_text IS NULL`.
  - Update `packages/worker/src/repos/dashboard.test.ts`: give the translated fixture a real `translated_text` value, and add assertions for `failed`, `pending`, status/text mismatch, `translate_enabled = 0`, and cross-tenant isolation.
  - Remove `/api/ai-config`, `/api/ai-config/test`, `/api/watchlists/:id/translate` from `packages/worker/src/index.ts`; remove `TranslateFn` from `packages/worker/src/types.ts`.
  - Add explicit `app.all("/api/*", (c) => c.json({ error: "Not found" }, 404))` in `packages/worker/src/index.ts` **before** the static SPA `app.all("*")` fallback so removed API endpoints (`GET /api/ai-config`, `PUT /api/ai-config`, `POST /api/ai-config/test`, `POST /api/watchlists/:id/translate`) return JSON `404` instead of SPA HTML `200`. Add negative HTTP L2 assertions for all four removed paths.
  - Remove legacy AI fixture/provider code from:
    - `fixtures/primitives.ts`, `fixtures/protocol.ts`, `fixtures/providers.ts`, `fixtures/e2e.ts`
    - `packages/worker/dev/local-runtime.ts` (remove `/api/ai-config` setup while keeping `/api/integrations/zheto` and `fixtureVersion` ownership intact)
    - `packages/worker/src/test/external-binding.ts` (remove `/chat/completions` branch in `successfulExternal`)
    - `packages/worker/src/lib/external.test.ts`, `packages/worker/src/test/mock-data.test.ts` (keep historical Demo SQL rows explicitly documented as legacy-status compatibility data), `packages/worker/src/routes/ai-zheto-dashboard.test.ts`
    - `packages/worker/test/e2e/{all-routes,tenant-isolation,ingest-graph}.http.test.ts`
  - Update root `package.json` `test:ai` script to remove references to deleted AI tests (keep/scope cleanly).
- **Shared**:
  - Remove `AiConfigPublic` from `packages/shared/src/dtos.ts` and `packages/shared/src/index.ts`.
- **UI**:
  - Delete `packages/ui/src/api/ai.ts`, `packages/ui/src/viewmodels/ai-settings-vm.ts` (+ `.test.ts`), `packages/ui/src/lib/translate-result.ts` (+ `.test.ts`).
  - Temporarily remove AI section from `settings-page.tsx`, translate button / auto-translate switch / translate orchestration from `watchlist-detail-vm.ts` and `watchlist-detail-page.tsx`, and legacy translation hooks/props from `post-card-shell.tsx`, `tweet-card.tsx`, `custom-item-card.tsx`, `post-detail-dialog.tsx`, and `watchlist-card-footer.tsx`. (Keep existing link preview fetching and zhe.to saving untouched.)
  - Update `packages/ui/src/api/modules.test.ts`, `watchlist-detail-vm.test.ts`, and `e2e/tokens-settings-flow.pw.ts`.
- **Exit gate**: Common verification gate + isolated `bun run test:l2 && bun run test:l3` green -> atomic commit #1.

---

### Phase 2 · Passive Cloud Storage Layer (`feat: add settings prompts and batch translation write`)

Add minimal, passive D1 read/write endpoints with zero LLM awareness and shared pure validation contracts in `@xray/shared`.

#### 2.1 Shared validation & DTO contracts (`packages/shared/src/translations.ts` & `dtos.ts`)

Export from `@xray/shared`:
- Constants:
  - `SETTINGS_PROMPT_MAX = 4_000`
  - `TRANSLATION_WRITE_MAX = 25`
  - `TRANSLATION_TEXT_MAX = 20_000`
  - `TRANSLATION_SUMMARY_MAX = 4_000`
  - `TRANSLATION_MUTATION_ID_MAX = 64`
  - `TRANSLATIONS_BODY_MAX_BYTES = 512 * 1024` (512 KiB; well below local proxy 2 MiB cap)
- Pure DTOs (distinct read vs. patch result types):
  - `SettingsDto`: `{ email: string; name: string | null; image: string | null; ingest: { windowHours: number }; ai: { translationPrompt: string | null; summaryPrompt: string | null } }`
  - `SettingsPatchInput`: `{ ingest?: { windowHours?: number }; ai?: { translationPrompt?: string | null; summaryPrompt?: string | null } }`
  - `SettingsPatchResult`: `{ ingest: { windowHours: number }; ai: { translationPrompt: string | null; summaryPrompt: string | null } }`
  - `TranslationWriteMode = "initial" | "force" | "quote_only"`
  - `ItemTranslationWriteInput`:
    ```ts
    {
      id: number;
      mutationId: string; // stable client-generated UUID/token (1..64 non-empty chars)
      mode: TranslationWriteMode;
      contentVersion: number; // positive safe integer
      baseTranslationVersion: number; // non-negative safe integer
      translatedText?: string | null; // required non-empty for "initial" | "force"; omitted/null for "quote_only"
      quotedTranslatedText?: string | null; // required non-empty for "quote_only"; optional for "initial" | "force"
      summaryText?: string | null; // optional for "initial" | "force"; ignored for "quote_only"
    }
    ```
  - `ItemTranslationWriteResult`: `{ updated: Array<{ id: number; translationVersion: number }>; rejectedIds: number[] }`
- Pure validators shared by BOTH Worker routes and the Phase 3 browser tool:
  - `normalizeTranslationWriteItem(raw)`: validates positive safe integer `id`, non-empty trimmed `mutationId` (`1..64` chars), valid `mode`, positive safe integer `contentVersion`, non-negative safe integer `baseTranslationVersion`, and mode-appropriate trimmed text/quote/summary length bounds (`<= 20_000` / `<= 4_000`).

#### 2.2 Cloud-synced prompts in `GET/PATCH /api/settings`

- Keys in existing `settings` table (`PRIMARY KEY (user_id, key)`):
  - `ingest.windowHours`
  - `ai.translationPrompt`
  - `ai.summaryPrompt`
- `GET /api/settings`: returns full `SettingsDto` (including any legacy `>4000`-char migrated prompt verbatim so users can read, keep untouched while editing other settings, or shorten/clear it).
- `PATCH /api/settings`:
  - Validates the full payload upfront before touching D1:
    - Rejects non-object, empty `{}` body, empty `{ ingest: {} }` / `{ ai: {} }`, unknown top-level/nested keys, wrong types (`400`).
    - `ingest.windowHours` (when provided): integer `1..168`.
    - `ai.translationPrompt` / `ai.summaryPrompt` (when provided): `null` or blank string clears via `DELETE FROM settings WHERE user_id = ? AND key = ?`; non-empty trimmed string must be `<= SETTINGS_PROMPT_MAX` (`4_000` chars). Omitted fields remain untouched.
  - Applies all validated changes atomically in a **single `db.batch(...)`** of UPSERT/DELETE statements.
  - Returns `SettingsPatchResult` (`{ ingest: { windowHours }, ai: { translationPrompt, summaryPrompt } }`).

#### 2.3 Versioned item schema, atomic `updateItem`, and authoritative X text (`0012_item_translation_versions.sql`)

- Migration `packages/worker/migrations/0012_item_translation_versions.sql`:
  ```sql
  ALTER TABLE items ADD COLUMN content_version INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE items ADD COLUMN translation_version INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE items ADD COLUMN last_translation_mutation_id TEXT;
  ```
- Extend `packages/worker/src/test/migration-0011.test.ts` to also apply `0012` after `0011` and verify defaults (`content_version = 1`, `translation_version = 0`, `last_translation_mutation_id = NULL`).
- Update `packages/worker/src/repos/items.ts`:
  - Include `contentVersion` and `translationVersion` in `ItemRow` and `ItemDto` (never exposing internal `last_translation_mutation_id` in public DTOs).
  - Rewrite `updateItem()` to avoid read-modify-write races: execute a **single atomic conditional `UPDATE`** modifying **only** the fields explicitly passed in `input`:
    - When `input.text === undefined` (title/author-only PATCH): updates ONLY supplied `title`/`author_username` columns without touching `text`, `content_version`, or translation columns.
    - When `input.text !== undefined`: checks `text <> ?` directly inside SQL against the live DB row; ONLY when `text` actually changes does it atomically increment `content_version = content_version + 1`, clear `translated_text = NULL`, `quoted_translated_text = NULL`, `summary_text = NULL`, `ai_status = 'not_requested'`, `ai_status_updated_at_ms = ?`, `translation_error = NULL`, `last_translation_mutation_id = NULL`.
  - Update manual `ItemDto` / `TimelineItem` fixtures in tests (e.g. `packages/ui/src/viewmodels/watchlist-detail-vm.test.ts`, `packages/worker/src/lib/item-preview.test.ts`, and any other test constructing `ItemDto`) with `contentVersion: 1, translationVersion: 0`.
  - **Authoritative text for edited X posts**: When `item.contentVersion > 1`, `itemToTweet(item)` uses `item.text` as the authoritative post body (overriding raw `payload.body.tweet.text` / `note_tweet` / unwrapped retweet text) so UI display, query output, and translation input always agree after an ingest PATCH edit. (Unedited posts with `contentVersion === 1` keep existing `tweetFullText(effectiveTweet) || item.text` behavior.)

#### 2.4 Optimistically versioned, idempotent batch write `PUT /api/watchlists/:id/translations`

- **Auth & host boundary**: Browser-only (`accessAuth` + `originCheck`; ingest host returns `404`).
- **Body cap**: Reads raw body via `readBoundedBody(c, TRANSLATIONS_BODY_MAX_BYTES)` (`413` on overflow) before `JSON.parse`.
- **Ownership**: `getWatchlist(db, user.id, watchlistId)` -> `404` if missing or owned by another user.
- **Validation**:
  - Rejects non-object body or unrecognized top-level keys such as spoofed `user_id` (`400`).
  - Validates `items` is an array of length `1..25` (`26` rejected with `400`) **before** deduplication.
  - Validates every element via `normalizeTranslationWriteItem` before collapsing duplicate `id`s (last-write-wins within the single request).
- **Atomic D1 batch execution (`db.batch` + `RETURNING`)**:
  - Runs a single `db.batch(...)` of prepared statements (at most 25 statements, <= 16 bind params per statement).
  - Every mode supports **idempotent retry** via `last_translation_mutation_id`: if D1 already committed `mutationId` on the same `content_version` (e.g. network dropped after commit before client got `200`), the `CASE` expressions keep existing columns and `translation_version` intact and return `{ id, translation_version }` cleanly without double-incrementing or falsely conflicting!
    - **`mode = "initial"`** (auto/first translate — never overwrites an existing translation):
      ```sql
      UPDATE items
      SET translated_text = CASE WHEN last_translation_mutation_id = ? THEN translated_text ELSE ? END,
          quoted_translated_text = CASE WHEN last_translation_mutation_id = ? THEN quoted_translated_text ELSE ? END,
          summary_text = CASE WHEN last_translation_mutation_id = ? THEN summary_text ELSE ? END,
          ai_status = 'succeeded',
          ai_status_updated_at_ms = CASE WHEN last_translation_mutation_id = ? THEN ai_status_updated_at_ms ELSE ? END,
          translation_error = NULL,
          last_translation_mutation_id = ?,
          translation_version = CASE WHEN last_translation_mutation_id = ? THEN translation_version ELSE translation_version + 1 END
      WHERE id = ? AND user_id = ? AND watchlist_id = ? AND content_version = ?
        AND (last_translation_mutation_id = ? OR (translation_version = ? AND translated_text IS NULL))
      RETURNING id, translation_version
      ```
    - **`mode = "force"`** (explicit Re-translate — overwrites all 3 translation fields for matching `content_version` + `baseTranslationVersion`):
      Same `CASE`/idempotency structure with `WHERE ... AND (last_translation_mutation_id = ? OR translation_version = ?)`.
    - **`mode = "quote_only"`** (fxtwitter late referenced-post supplement — fills ONLY `quoted_translated_text` without touching `translated_text` or `summary_text`):
      Updates ONLY `quoted_translated_text`, `ai_status_updated_at_ms`, `last_translation_mutation_id`, and `translation_version` under `WHERE ... AND (last_translation_mutation_id = ? OR (translation_version = ? AND translated_text IS NOT NULL AND quoted_translated_text IS NULL)) RETURNING id, translation_version`.
  - Collects `updated: Array<{ id, translationVersion }>` from `RETURNING` rows; all other deduplicated `id`s go uniformly into `rejectedIds` (never leaking foreign-tenant existence vs. version conflict).
- **HTTP security & boundary test matrix (unit + L2)**:
  - Browser valid Access + matching Origin -> `200` (`initial`, `force` overwrite, `quote_only`, duplicate ID collapse, idempotent retry after simulated lost response).
  - Missing Access JWT -> `401`; Bearer push/query token only -> `401`.
  - Production missing/mismatched `Origin` -> `403` (verified via dedicated `originCheck` middleware unit test in production mode).
  - Ingest host `PUT /api/watchlists/:id/translations` & `PATCH /api/settings` -> `404`.
  - Foreign tenant watchlist -> `404`.
  - Owned watchlist with mixed valid item + foreign-tenant item + other-watchlist item + stale `contentVersion` + stale `baseTranslationVersion` -> updates ONLY valid rows, returns exact `updated` + `rejectedIds`.
  - `26`-item payload -> `400`; invalid item inside batch -> `400` (atomic — 0 rows written); `>512 KiB` UTF-8 payload -> `413`; spoofed `user_id` -> `400`; concurrent title-only vs. text `updateItem` PATCH, same-text no-op PATCH, and X post edit invalidating translation and updating `contentVersion`.
- **Exit gate**: Common verification gate + isolated `bun run test:l2` green -> atomic commit #2.

---

### Phase 3 · Decoupled Local Translation Engine (`feat: add ai sdk magpie translation engine`)

Install in `packages/ui/package.json` ONLY (using `https://mirrors.tencent.com/npm/` if main mirror serves older `7.1.18`, committing `bun.lock`):
- `ai` (`7.1.23`)
- `@ai-sdk/openai-compatible` (`3.0.112`)
- `zod` (`^4.1.8`)

Strict boundary under `packages/ui/src/translator/`: **zero React imports, zero DOM globals (`window`, `document`, `localStorage`)**. All I/O (`StorageLike`, `fetch`, `putBatch`, timers/clock) is injected.

```text
packages/ui/src/translator/
├── index.ts                 # Public barrel
├── types.ts                 # Pure data contracts & interfaces
├── config.ts                # MagpieConfig defaults, strict local URL policy, StorageLike persistence
├── config.test.ts
├── magpie-client.ts         # GET /v1/models group discovery, POST probe test, createOpenAICompatible model
├── magpie-client.test.ts
├── pending-store.ts         # Per-mutation localStorage recovery store (zero cross-tab array clobber)
├── pending-store.test.ts
├── batch-flusher.ts         # Shared pub/sub single-flight byte-budgeted flusher + shared keepalive budget
├── batch-flusher.test.ts
├── agent-runner.ts          # Vercel AI SDK ToolLoopAgent (toolCallConcurrency: 1, lease protocol)
├── coordinator.ts           # Per-watchlist async coordinator, lease/queue state machine, run & stop epochs
└── coordinator.test.ts      # Deterministic async stability suite using ai/test MockLanguageModelV4
```

#### 3.1 `config.ts`

- Constants:
  - `DEFAULT_MAGPIE_ORIGIN = "http://127.0.0.1:3425"`
  - `DEFAULT_MAGPIE_GROUP = "group/fast"`
  - `DEFAULT_TRANSLATION_PROMPT = "Translate to Simplified Chinese. Keep proper nouns, handles, URLs, and code identifiers verbatim."`
- `normalizeMagpieOrigin(raw)`:
  - Strictly returns an origin string with **no trailing slash and no `/v1`** (e.g. `"http://127.0.0.1:3425"`).
  - **Strict local-only URL policy**:
    - Plaintext `http:` allowed **ONLY** for loopback (`127.0.0.1`, `localhost`, `[::1]`) to avoid mixed-content blocks and non-local cleartext leakage.
    - `https:` allowed **ONLY** for loopback or registered local/dev tunnel suffix (`.hexly.ai`).
    - Rejects embedded credentials (`username`/`password`), query strings, fragments, and unexpected path segments (only empty path, `/`, `/v1`, or `/v1/` are accepted and stripped so `/v1` is never doubled).
- `loadMagpieConfig(storage)` / `saveMagpieConfig(storage, cfg)`:
  - Gracefully handles throwing `StorageLike`, corrupt JSON, and whitespace-only keys.
- `isMagpieConfigured(cfg)` requires valid normalized origin, non-empty trimmed `apiKey`, and non-empty trimmed `group`.

#### 3.2 `magpie-client.ts`

- Single `/v1` join helper: `magpieV1Base(origin) => `${normalizeMagpieOrigin(origin)}/v1``.
- Helper `combineAbortSignals(signals: Array<AbortSignal | undefined>)`: filters out `undefined` before calling `AbortSignal.any(...)` (avoiding `TypeError` on optional signals) so SDK internal signals, run abort signals, and per-step timeouts compose cleanly!
- Custom `fetch` wrapper strips any SDK-added `User-Agent` header before calling the injected `fetch`, and enforces per-request timeout (`STEP_TIMEOUT_MS = 45_000` for model calls, `PROBE_TIMEOUT_MS = 10_000` for settings checks).
- `listMagpieGroups(cfg, { fetchImpl, signal, timeoutMs })`:
  - Calls `GET ${v1Base}/models` with `Authorization: Bearer ${cfg.apiKey}`.
  - Deduplicates and filters `data[].id` starting with `"group/"`, placing `"group/fast"` first and sorting the remainder alphabetically.
  - Classifies failures cleanly: `401` -> `"Invalid Magpie Gateway Key"`, `403` -> `"Origin not whitelisted in Magpie CORS settings"`, timeout -> `"Magpie request timed out"`, network/`TypeError` -> `"Cannot reach local Magpie (verify Magpie is running and this origin is whitelisted)"`.
- `testMagpieConnection(cfg, opts)`:
  - Calls `listMagpieGroups`, checks `groupFound`, and runs a minimal `POST ${v1Base}/chat/completions` probe (`max_tokens: 16`) so CORS `POST` + Gateway Key + group routing are verified end-to-end.
- `createMagpieModel(cfg, opts)`:
  - Uses `createOpenAICompatible({ name: "magpie", baseURL: magpieV1Base(cfg.baseUrl), apiKey: cfg.apiKey, fetch: wrappedFetch })(cfg.group)`.

#### 3.3 `pending-store.ts` & `batch-flusher.ts` (Per-Mutation Persistence + Shared Pub/Sub Serial Flusher)

- **Three distinct concurrency identifiers (eliminating blind `Math.max` overwrite!)**:
  1. `contentVersion`: D1 source-text version.
  2. `translationVersion`: D1 confirmed translation version.
  3. `mutationId`: unique UUID identifying one local translation write operation.
- **Per-Mutation Persistent Recovery Store (`pending-store.ts`)**:
  - Stores **one key per mutation** (`xray.pt.v1:${dbScope}:${userId}:${watchlistId}:${mutationId}`) instead of read-modify-write on a shared array key -> eliminates cross-tab lost updates!
  - `dbScope` uniquely identifies the backing database so Demo resets NEVER replay stale pending records onto fresh fixed Demo IDs:
    - Hosted Prod (`xray.hexly.ai`): `"hosted"`
    - Local Prod mode (`mode === "prod"`): `"local-prod"`
    - Local Demo mode: `"demo:${ownerId}"` derived from persistent `state.owner.id` (survives normal Demo restarts, changes automatically on `env:db init --mode demo` reset; surfaced via `/__local/state` or `/api/me` local metadata)
    - Local E2E mode: `"e2e:${instanceId}"` (disposable per run)
  - Persisted payload stores `{ mutationId, parentMutationId, seq, createdAtMs, record }` (preserving real `parentMutationId` and monotonic local `seq`!).
  - On load/recovery: prune records older than 24h, cap at 50 records per scope, sort by `seq` ascending (independent of `localStorage` enumeration order), validate tenant/watchlist match, and rebuild causal chains cleanly:
    - Root records (`parentMutationId === null` or parent already confirmed/absent) restore into the lane head with their **original `baseTranslationVersion`** (never blindly promoted).
    - Child records whose `parentMutationId` matches a loaded parent restore into the `queued` slot behind that parent with their **real `parentMutationId` preserved**, so the parent replays first (idempotently confirming `vNext`) and advances the child's `baseTranslationVersion` before the child sends!
  - Surfaces storage write / `QuotaExceededError` failures via `onStorageError` (never swallowed silently).
  - Deletion ALWAYS matches exact `mutationId` (never wipes a newer mutation for the same `itemId`).
- **Shared Pub/Sub Flusher Registry (per page session)**:
  - `getOrCreateFlusher(scopeKey, transport)` keys by `${dbScope}:${userId}:${watchlistId}` and holds ONLY transport, per-item lanes, recovery flag, and confirmed high-water versions.
  - Exposes `subscribe(listener)` -> `unsubscribe()` and `getSnapshot()`.
  - `recoverPendingOnce()` runs idempotently **once** per scope before new work is enqueued (even under React `StrictMode` double-mount!).
  - Registry evicts a scope entry once `subscribers.size === 0`, all per-item lanes are empty, and `keepaliveInFlight === 0`.
- **Two-Slot Per-Item Causal Lane & Merge Rules (`batch-flusher.ts`)**:
  - Instead of a single map overwritten by `itemId`, each `itemId` maintains a 2-slot lane: `{ inFlight: MutationEntry | null; queued: MutationEntry | null }` where `MutationEntry = { mutationId, parentMutationId, seq, record, attempts, firstQueuedAtMs, nextEligibleAtMs }`.
  - **Enqueue & merge rules (closes triple re-translate, `quote_only` clobber, and lost-response parent retry!)**:
    1. **New `initial` / `force` mutation `C` arriving**:
       - If `lane.queued` exists (unsent): `C` replaces `lane.queued`, **inheriting `lane.queued.parentMutationId`** (e.g. if `A` is `inFlight`, `B` was `queued` with `parent=A`, then `C` replaces `B` with `parent=A`!), and synchronously deletes the superseded `lane.queued.mutationId` from `pending-store`!
       - Else if `lane.inFlight` exists: `C` enters `lane.queued` with `parentMutationId = lane.inFlight.mutationId`.
       - Else: `C` enters `lane.queued` with `parentMutationId = null`.
    2. **New `quote_only` mutation `Q` arriving**:
       - If `lane.queued` already holds an unsent `initial` or `force` mutation: **merge** `Q.quotedTranslatedText` directly into `lane.queued.record` (keeping `mode: "initial" | "force"`, `translatedText`, `summaryText`, and `parentMutationId`, minting a fresh `mutationId` and deleting the replaced unsent key from `pending-store`) — `quote_only` NEVER overwrites an unsent full body mutation!
       - Else if `lane.inFlight` exists: `Q` enters `lane.queued` with `parentMutationId = lane.inFlight.mutationId` (waiting for body confirmation `v1` before sending `quote_only` with `base=1`).
       - Else: `Q` enters `lane.queued` with `parentMutationId = null`.
  - **Causal parent resolution across LLM generation (`confirmedMutations`)**:
    - Flusher maintains a bounded in-memory `confirmedMutations: Map<string, { itemId: number; translationVersion: number }>` (capped at 256 recent confirmed `mutationId`s) and exposes `getLatestMutationId(itemId): string | null`.
    - When `enqueue(record, { dependsOnMutationId })` receives a child mutation `B` whose `dependsOnMutationId` already confirmed while the model was generating `B` (so `lane.inFlight` and `lane.queued` are now empty), flusher looks up `confirmedMutations.get(dependsOnMutationId)`: if present for the same `itemId`, `B` advances `baseTranslationVersion = confirmed.translationVersion` with `parentMutationId = null` (strictly matched by exact `mutationId`, never blind `Math.max`!).
  - **Parent in-flight retry, crash-safe confirmation & failure propagation**:
    - Because `lane.inFlight` is separate from `lane.queued`, if `lane.inFlight` (parent `A`) suffers a retryable network error (including lost HTTP response after D1 commit!) while child `B` sits in `lane.queued`, `A` stays in `lane.inFlight` with its own retry budget (`attempts`, `nextEligibleAtMs`) and retries with the **exact same `mutationId`**!
    - Once `A` confirms `{ id, translationVersion: vNext }`:
      1. Record `confirmedMutations.set(A.mutationId, { itemId: id, translationVersion: vNext })`.
      2. If `lane.queued?.parentMutationId === A.mutationId`: advance `lane.queued.record.baseTranslationVersion = vNext` and `lane.queued.parentMutationId = null`, and **if `lane.queued` is already persisted in `pending-store`, overwrite `lane.queued`'s persisted record FIRST** before removing `A` (crash-safe ordering: reload before step 2 replays `A -> B`; reload after step 2 sees `B` already persisted at `vNext`!).
      3. Clear `lane.inFlight` and delete `A.mutationId` from `pending-store`.
    - If `A` is rejected (`rejectedIds`, CAS conflict) or hits auth/not-found (`401`/`403`/`404`): clear `lane.inFlight`, remove `A.mutationId` from `pending-store`, and fail/unlink dependent `lane.queued` cleanly (surfacing conflict/auth error to subscribers so UI never sends a stale child).
    - If `A` fails with client payload error (`400`/`413`, never committed to D1): clear `lane.inFlight`, remove `A.mutationId`; if `lane.queued` is a full `initial`/`force` replacement, unlink `lane.queued.parentMutationId = null` (keeping `A`'s original `baseTranslationVersion`) so `B` proceeds; if `lane.queued` is `quote_only`, fail `B` too.
    - If `A` exhausts retryable network retries (D1 state unknown): persist both `A` and `B` (with `B.parentMutationId = A.mutationId`) in `pending-store`, keep them paused pending next explicit `flush()` or reload, and notify `onError`.
  - **Strict Single-Flight Transport, Dual Budgeting & Unified Scheduler**:
    - At most 1 HTTP `PUT` request in flight across the entire flusher (`transportInFlight: boolean`).
    - Unified scheduler selects eligible entries across lanes (`lane.inFlight` retry-ready entries first, then `lane.queued` entries with `parentMutationId === null`) where `now >= entry.nextEligibleAtMs` — backoff-delayed entries are NEVER prematurely pulled by `maxWaitMs`, new `enqueue`, or unrelated batches!
    - **Batch slicing** (normal mode): up to `batchSize = 10` entries **AND** exact UTF-8 serialized byte length `<= FLUSHER_NORMAL_MAX_BYTES` (`384 KiB`). A single entry between `384 KiB` and `512 KiB` sends as a 1-item batch; any entry exceeding `512 KiB` fails permanently (`payload_too_large`).
    - **Anti-starvation timers**: `debounceMs = 1200ms` (resets on new `enqueue`) **AND** `maxWaitMs = 5000ms` anchored at the oldest eligible entry's `firstQueuedAtMs`.
    - **Per-record retry & HTTP classification**: auto-retry ONLY network (`status === 0`), `408`, `429`, `5xx` (per-entry `attempts <= maxRetries = 2`, backoff `500ms`, `1500ms`, never reset by unrelated successful batches); non-retryable `400`/`401`/`403`/`404`/`409`/`413` resolve immediately per rules above (and stale errors on superseded `mutationId`s never fire!).
    - **Explicit `flush({ waitForBackoff?: boolean })` result**: resolves to `{ confirmedIds: number[]; rejectedIds: number[]; failedIds: number[]; pendingIds: number[] }` once all eligible work reaches terminal state (or includes backoff-deferred IDs in `pendingIds` when `waitForBackoff` is false).
- **Page-Wide Keepalive Budget & Safe Unload (`flushKeepalive()`)**:
  - Shared module-level `pageKeepaliveBudget` (`MAX_PAGE_KEEPALIVE_BYTES = 48 * 1024`) tracks outstanding keepalive bytes across **all** flushers in the page.
  - Sequence on `visibilitychange(hidden)` / `pagehide` / `dispose()`:
    1. **Persist first**: synchronously save ALL unconfirmed lane entries (both `lane.inFlight` AND `lane.queued`, preserving real `parentMutationId` and `seq`) to `pending-store` BEFORE attempting any network send.
    2. **Preserve single-flight**: if `transportInFlight` is true on this flusher channel, do NOT spawn a competing keepalive `PUT` (all unconfirmed entries are already safely persisted in `pending-store` with their causal `parentMutationId` and `mutationId` idempotency!).
    3. **Deduplicate repeated lifecycle events**: skip mutations already in `keepaliveDispatchedIds` so `hidden -> pagehide -> dispose` fires each eligible root mutation at most once.
    4. **Respect shared 48 KiB budget**: slice eligible root mutations (`parentMutationId === null`) fitting within remaining `pageKeepaliveBudget`, send via `putBatch(chunk, { keepalive: true })`, and only remove from `pending-store` upon matching `mutationId` confirmation!

#### 3.4 `agent-runner.ts` + `coordinator.ts` (AI SDK `ToolLoopAgent` + Lease State Machine)

- **Strict Per-Item Queue State Machine & Merge Rules**:
  - States: `queued` -> `leased` -> `completed` | `failed`.
  - Priority lane (`priority: true`, single-card Translate / Re-translate) always dequeues ahead of normal lane (`auto` / topbar batch).
  - Each entry stores `{ item, origin: "auto" | "manual", mode: TranslationWriteMode, generation, attemptCount, state, activeLeaseId, pendingQuoteSupplement }`.
  - **Enqueue merge rules**:
    - `mode === "initial"` skips items already having `translatedText != null`.
    - Manual `force: false` on an already-`queued` `auto` item: promotes `origin = "manual"` and moves to priority lane.
    - Manual `force: false` on an already-`leased` `auto` item: promotes `origin = "manual"` (so `cancelAutoItems()` preserves it!).
    - Manual `force: true` (Re-translate) on any `queued` or `leased` item: bumps `generation`, synchronously invalidates any `activeLeaseId`, sets `origin = "manual"`, `mode = "force"`, clears `pendingQuoteSupplement`, resets `attemptCount = 0`, and moves to priority lane!
    - Fresh manual enqueue or new-page auto enqueue resets `noProgressRuns = 0` and starts a fresh continuation budget for the newly enqueued work.
  - `remainingCount = count(queued) + count(leased)`.
- **Explicit Lease Protocol & Context Budgets**:
  - Budgets per `ToolLoopAgent` run (prevents context overflow across multi-turn history!):
    - `MAX_BATCH_ITEMS = 8` (tool `limit` clamped `1..12`)
    - `MAX_BATCH_CHARS = 12_000` per `list_pending_posts` call (always admitting at least 1 item)
    - `MAX_CONCURRENT_LEASED = 12` (hard cap on simultaneously leased items)
    - `MAX_RUN_INPUT_CHARS = 36_000` cumulative text leased inside one agent run (once reached, `list_pending_posts` returns `{ posts: [], remaining_count, message: "Run input budget reached; finish leased translations" }` and continuation starts a fresh clean agent history!)
    - `MAX_STEPS_PER_RUN = 12` (`isStepCount(12)`)
    - `MAX_OUTPUT_TOKENS = 8_192` per model step (configurable via `maxOutputTokens`)
  - **`list_pending_posts` tool**:
    - `inputSchema`: `z.object({ limit: z.number().int().min(1).max(12).optional() })`
    - Leases ONLY `queued` items (`queued -> leased`) up to `min(limit ?? 8, MAX_CONCURRENT_LEASED - currentLeased)` and `MAX_BATCH_CHARS` / remaining `MAX_RUN_INPUT_CHARS`.
    - Creates unique `lease_id` (`L<runId>-<seq>`) in `leases: Map<string, LeaseRecord>` bound to `{ leaseId, runId, itemId, generation, contentVersion, baseTranslationVersion, dependsOnMutationId, mode, quotedTextFingerprint }` (where `dependsOnMutationId = flusher.getLatestMutationId(itemId)` captures any in-flight/queued local parent mutation active at lease time!).
    - Returns `{ posts: [{ lease_id, id, text, quoted_text?, mode }], remaining_count }`.
  - **`write_translations` tool**:
    - `inputSchema`: uses AI SDK `jsonSchema<{ items: unknown[] }>(...)` declaring clear OpenAI JSON Schema property types & descriptions (`lease_id`, `id`, `translated_text`, `quoted_translated_text`, `summary_text`) for model guidance, while its runtime `validate` checks ONLY `{ items: Array }` with `1 <= items.length <= 20` — so malformed elements (`null`, numeric `translated_text`, string `id`, missing `lease_id`) NEVER reject the entire tool batch before `execute` runs!
    - Inside `execute`: runs per-item validation, lease consumption, and queue update **synchronously** in strict order:
      1. Safely parse raw element fields (`lease_id` string, positive integer `id`, optional string/null texts); malformed elements go directly to `rejected_items`.
      2. Look up active `lease` by `lease_id`; reject unknown/expired/consumed/wrong-`id`/wrong-`runId`/stale-`generation` leases into `rejected_leases` (leaving newer generation untouched!).
      3. Generate `mutationId = createMutationId()`, assemble full `ItemTranslationWriteInput` injecting `mode`, `contentVersion`, and `baseTranslationVersion` from the verified `lease` (forcing `summaryText = null` ONLY when `promptsStatus === "loaded"` and `summaryPrompt == null`).
      4. Validate with `@xray/shared` `normalizeTranslationWriteItem(dto)`; invalid items go to `rejected_items` WITHOUT consuming the lease or mutating UI/flusher!
      5. Synchronously consume the lease, transition item `leased -> completed`, increment `run.writtenCount`, fire `onTranslated(snapshot)` (live UI update; for `quote_only`, updates ONLY `quotedTranslatedText`, preserving `translatedText` & `summaryText`!), and call `flusher.enqueue(dto, { dependsOnMutationId: lease.dependsOnMutationId })`!
      6. If `entry.pendingQuoteSupplement` arrived while the item was `leased` (and `quotedTranslatedText == null` and not superseded by manual `force`), schedule one bounded `quote_only` follow-up task guarded by `${itemId}:${contentVersion}:${quotePostId}`!
      7. Return `{ saved_ids, rejected_leases, rejected_items, remaining_count }`.
  - `force`, `cancel`, `dispose`, `removeItem`, and `cancelAutoItems` synchronously delete matching leases from `leases`.
- **AI SDK `ToolLoopAgent` Configuration**:
  - Uses `new ToolLoopAgent({ model, instructions, tools, stopWhen, toolCallConcurrency: 1, maxRetries: 1, maxOutputTokens: 8_192 })` from `ai@7.1.23`.
  - `stopWhen`: `[isStepCount(MAX_STEPS_PER_RUN), () => workspace.remainingCount() === 0]` — halts immediately after the final `write_translations` step with zero extra summary LLM call!
  - Timeouts: per-step `STEP_TIMEOUT_MS = 45_000` in `magpie-client` wrapper + per-run `RUN_TIMEOUT_MS = 180_000` composed cleanly via `combineAbortSignals([run.controller.signal, AbortSignal.timeout(RUN_TIMEOUT_MS)])`.
- **Run Identity, Stop Epoch & Explicit Exit Classification**:
  - `stopEpoch`: incremented whenever user clicks Stop or switches watchlist; delayed async producers (`fetchSettings`, `requestItemPreview`) capture `stopEpoch` before awaiting and refuse to auto-enqueue if `stopEpoch` changed!
  - Each `startRun()` creates immutable `run = { runId, epoch, controller, writtenCount: 0, enqueuedAfterStart: false }` and sets `activeRun = run`. Every callback / `finally` checks `activeRun === run && epoch === run.epoch`.
  - Normal resolution cleanup & exit classification:
    - **First, on ALL normal exit paths (BEFORE classification)**: release every still-active `leased` item owned by `run.runId` — remove from `leases`, transition `leased -> queued`, increment `attemptCount += 1`, move any item reaching `attemptCount >= MAX_ITEM_ATTEMPTS` (`2`) to `failed`, and recompute `remainingCount`! (Ensures partially completed runs — e.g. 5 of 8 written — immediately make the remaining 3 eligible for the continuation run instead of stranding stale leases.)
    - **Then classify exit**:
      1. **`completed`**: `remainingCount === 0` -> `running = false`, reset `noProgressRuns = 0`, `continuations = 0`.
      2. **`progress_remaining`**: `run.writtenCount > 0 && remainingCount > 0` -> reset `noProgressRuns = 0`; auto-continue up to `MAX_CONTINUATIONS = 8` per continuous batch (if new items arrived after start, refresh budget); if exceeded, fail remaining cleanly.
      3. **`stalled_no_progress`**: `run.writtenCount === 0 && remainingCount > 0` -> increment `noProgressRuns`; auto-continue ONLY if `noProgressRuns < MAX_NO_PROGRESS_RUNS` (`2`) and actionable queued items remain; otherwise mark remaining failed and stop!
  - `cancelAutoItems()`: deletes `auto` items in `queued` AND removes/invalidates `auto` items in `leased` (transitioning them out of active state cleanly without error); aborts active run ONLY if zero `manual` items remain queued or leased!
  - `cancel({ flushMode?: "normal" | "keepalive" | "none" })` (default `"normal"`): increments `epoch` & `stopEpoch`, aborts `activeRun`, clears queues & leases, sets `running = false`, executes chosen flush mode.
  - `dispose()`: calls `cancel({ flushMode: "keepalive" })` (never spawns normal flush before keepalive!).

#### 3.5 Phase 3 Verification & Async Stability Test Matrix

Using `MockLanguageModelV4` from `ai/test`, controlled clocks, and deferred promises:
1. **Multi-turn drain (exact tool-call sequence)**: 18 items with `MAX_BATCH_ITEMS = 8` -> 3 `list_pending_posts` + 3 `write_translations` steps (6 tool steps total); verifies live `onTranslated` on batch 1 before batch 2 starts, and 0 extra summary model calls after batch 3 completes.
2. **Lease protocol 5-step out-of-order race**: `lease(id=7, gen=1)` -> `force Re-translate(id=7, gen=2)` -> `lease(id=7, gen=2)` -> late `write_translations(lease_id of gen=1)` -> rejected cleanly, `gen=2` succeeds.
3. **Mixed valid + malformed tool batch**: `null` element, numeric `translated_text`, string `id`, missing `lease_id`, blank/oversized text alongside 2 valid items in `write_translations` -> valid 2 saved & enqueued, malformed entries reported in `rejected_items` without aborting the batch before `execute`.
4. **Dynamic mid-run enqueue, partial run lease release & `auto -> manual` promotion**: `loadMore` adds items mid-run; single-card `force: true` jumps ahead; partial completion (5 of 8 leased written before early stop / step limit) releases remaining 3 leases back to `queued` so continuation finishes them; `cancelAutoItems()` cancels auto leased/queued items while keeping promoted manual item running!
5. **Early stop, double `list_pending_posts`, & context budget**: Plain-text model stop fails cleanly within `MAX_NO_PROGRESS_RUNS`; double `list_pending_posts` never re-leases or double-counts `attemptCount`; `MAX_RUN_INPUT_CHARS` stops leasing cleanly and continues in a fresh run.
6. **`cancel -> immediate restart -> late write -> old finally` race**: Old aborted run cannot clear or mutate new run; `stopEpoch` prevents delayed preview/settings promises from re-triggering auto-translate after Stop.
7. **Flusher 2-slot lane, triple re-translate, `quote_only` merge, idempotency & recovery**:
   - 25 items -> `10`, `10`, `5` strictly serial (`maxInFlight === 1`).
   - CJK/emoji/JSON-escaped payloads split by UTF-8 bytes (`<= 384 KiB` normal, `<= 48 KiB` shared page-wide keepalive across 2 flushers!).
   - **Triple consecutive re-translate (`A` in-flight, `B` queued, `C` replaces `B`)**: `C` inherits `parentMutationId = A.mutationId`, deletes `B` from `pending-store`, and advances `base` cleanly to `v4` when `A` confirms!
   - **`quote_only` merge vs. chained follow-up**: `quote_only` arriving while `initial`/`force` is unsent in `queued` merges into the full write; arriving while `initial`/`force` is `inFlight` chains with `parentMutationId = inFlight.mutationId`.
   - **Lost parent HTTP response + crash-safe ACK reload recovery**: `A` commits to D1 (`v3 -> v4`), response lost while `B` sits in `queued` -> reload restores `A -> B` in `seq` order, `A` idempotently confirms `v4`, and `B` commits `v5`; AND reload occurring right after `A` confirms (before `B` sends) finds `B` already updated to `base=4, parent=null` in `pending-store` and commits `v5`!
   - **Parent ACK during child LLM generation (`lease B -> ACK A -> enqueue B`)**: `A` is in-flight (`v3`), `B` leases capturing `dependsOnMutationId = A.mutationId` & `base=3`, `A` confirms `v4` while model is generating `B`, then `B` enqueues -> flusher matches `confirmedMutations.get(A.mutationId) = 4` and commits `B` at `v5` (verified for both `force` and `quote_only`)!
   - **Demo reset isolation**: `dbScope = "demo:${ownerId}"` changes after reset so stale pending records never match a fresh Demo DB.
   - Backoff (`nextEligibleAtMs`), `maxWaitMs`, per-record retry budget, HTTP status classification (`400`/`401`/`413` permanent vs. `500`/network retryable), and `flush()` result breakdown.
   - `hidden -> pagehide -> dispose` deduplication, persist-before-send, normal in-flight non-competition, per-mutation `pending-store` cross-tab safety, and quota error reporting.
8. **Browser & Worker bundle boundary checks**:
   - Explicit Vite browser build importing `packages/ui/src/translator/index.ts` succeeds with zero Node polyfill errors.
   - Inspect Worker server output at `packages/worker/.cloudflare/output/v1/workers/default/bundle/` (explicitly failing if `default/bundle/index.js` is absent; excluding `default/assets/`) to verify zero `ai` / `@ai-sdk` imports in the Worker server bundle.

- **Exit gate**: Common verification gate green -> atomic commit #3.

---

### Phase 4 · Thin UI Integration (`feat: wire local magpie translation into ui`)

#### 4.1 API & Storage Wiring

- Extend `packages/ui/src/api/client.ts`: `apiPut<T>(path, body, opts?: { keepalive?: boolean; signal?: AbortSignal })` so `PUT /api/watchlists/:id/translations` ALWAYS routes through `apiPath()` (`/__local/instances/{instanceId}/api/...` in local Demo/E2E), same-origin credentials, `ApiError` status mapping, and `{ success, data }` unwrapping.
- Update `packages/ui/src/api/settings.ts`: `fetchSettings(): Promise<SettingsDto>`, `patchSettings(input: SettingsPatchInput): Promise<SettingsPatchResult>`.
- Add `packages/ui/src/api/translations.ts`: `putWatchlistTranslations(watchlistId, items, opts)` using `apiPut`.

#### 4.2 Settings Page (`settings-page.tsx`, `settings-vm.ts`, `magpie-settings-vm.ts`)

- **Cloud Account & Prompts section** (D1 `settings` via `GET/PATCH /api/settings`):
  - `Ingest window hours (1–168)`
  - `Translation prompt` (concise default shown as placeholder; blank saves `null` to use default)
  - `Summary prompt (optional)` (blank disables AI Insight generation)
  - `settings-vm.ts` preserves `email` across `PATCH` (consuming `SettingsPatchResult`), sends a **minimal dirty-only PATCH** (so keeping a legacy `>4000`-char migrated prompt never blocks saving `windowHours` or the other prompt!), and tracks dirty baseline accurately across edits made while saving.
- **Local Magpie section** (`localStorage` via `translator/config.ts`, injected `StorageLike` & `fetch` into zero-DOM `magpie-settings-vm.ts`):
  - `Magpie URL` (default `http://127.0.0.1:3425`, validated by local-only URL policy)
  - `Gateway key` (`SensitiveInput`, never sent to X-Ray cloud)
  - `Model group` selector populated from live `listMagpieGroups()` (`group/*`, default `group/fast`, retaining saved value if offline)
  - `Refresh groups` & `Test connection` actions bound to monotonic `requestSeq` + config snapshot (ignoring stale responses and clearing stale "Connected" state whenever URL/Key/Group changes!).

#### 4.3 Watchlist Detail VM & Page (`watchlist-detail-vm.ts`, `watchlist-detail-page.tsx`)

- **Zero-DOM MVVM + React StrictMode-safe lifecycle**:
  - View injects adapters (`storage`, `fetch`, `envScope`, `userId`, `putTranslations`, `fetchSettings`, `requestPreview`) into `createWatchlistDetailVm`.
  - `vm.mount()` / `vm.unmount()` cleanly attach and detach subscriptions to the shared pub/sub flusher and recreate/reset the coordinator across React `StrictMode` double-mount (`mount -> unmount -> mount`) without hitting disposed singletons or leaking old VM listeners!
  - View wires `visibilitychange` (`hidden`) and `pagehide` to `vm.flushKeepalive()`.
- **Prompt loading safety (never silently wiping summaries)**:
  - Track `promptsStatus: "loading" | "loaded" | "unavailable"` separately from watchlist items load (watchlist posts ALWAYS render immediately even if `/api/settings` fails).
  - Auto-translate waits for `promptsStatus === "loaded"` (never silently runs with `summaryPrompt = null` if `/api/settings` failed!). Manual translate retries `fetchSettings()` once if `unavailable`, and surfaces an explicit error instead of running without knowing whether `summaryPrompt` is configured.
- **High-water version merging & race protection**:
  - Maintain `loadEpoch`, `settingsMutationSeq`, `pendingOverlays: Map<number, PendingOverlay>`, and `confirmedHighWater: Map<number, ConfirmedSnapshot>` (separate from optimistic `mutationId`).
  - When merging any `GET /api/watchlists/:id/items` response:
    - If `incoming.contentVersion > snapshot.contentVersion`: source was edited -> discard stale overlay/high-water and accept incoming.
    - Else if `pendingOverlay` exists for that `contentVersion`: preserve overlay on screen.
    - Else if `incoming.translationVersion < confirmedHighWater.translationVersion`: preserve `confirmedHighWater` snapshot (late GET cannot roll back a confirmed translation!); release `confirmedHighWater` ONLY once `incoming.translationVersion >= confirmedHighWater.translationVersion`!
  - Updating `translationVersion` on an item happens ONLY upon matching server confirmation `{ id, translationVersion }`, never optimistically before `PUT` succeeds.
  - Changing `sourceFilter` / `timeRange` or calling `removeItem(id)` cancels stale unstarted items and strips deleted items from coordinator and flusher.
- **fxtwitter `preview.post` & `leased` quote supplement**:
  - Add `hasItemPreviewData(preview)` (`Boolean(preview && (preview.title || preview.description || preview.imageUrl || preview.post))`) in `link-preview-card.tsx` so `TweetCard` propagates `preview.post`-only payloads via `onPreviewLoaded`.
  - Detect quote/reply preview candidates using BOTH `tweet.referenced_id` AND X status URLs in `presentation.links` (matching Worker `item-preview.ts`).
  - Before auto-translating candidate items without `item.preview`, pre-resolve via deduplicated `requestItemPreview(watchlistId, item.id)` (max concurrency 3, 4s timeout, checking `stopEpoch` before enqueueing!).
  - If `preview.post` arrives while item is `queued`: update queued `quotedText`; if it arrives while `leased` or after `initial` translation with `quotedTranslatedText == null` (and `translateEnabled` is ON, no manual `force` active), run at most one bounded `quote_only` supplement guarded by `${itemId}:${contentVersion}:${quotePostId}`!
- **Content extraction parity**:
  - Reuse `itemToTweet()` (respecting `contentVersion > 1` authoritative `item.text`) + `item.preview?.post` in `toTranslatableItem(item)` so displayed text and translation input match identically for normal posts, `note_tweet`, unwrapped retweets, quotes, replies, and custom items.
- **Topbar & Card UX**:
  - Topbar Translate button: when idle, enqueues all untranslated loaded items (shows clear error directing to Settings if Magpie key missing); when running, renders a clickable **Stop** button (NOT disabled by `loading={true}`!) with live progress tooltip (`Translating (3/12) · Click to stop`).
  - Auto-translate ON: runs on both initial `load()` AND `loadMore()` for untranslated items; silently skips if Magpie key is absent.
  - Card & Detail Dialog scope: cards retain existing link-preview fetching and zhe.to saving, while **all translation state and actions are pure prop-driven** from the Watchlist VM (zero direct translation API calls inside cards).
  - Fix `TweetCard`: apply `quotedTranslatedText` onto `resolvedQuotedTweet` whether it originates from `tweet.quoted_tweet` OR `loadedPreview.post`.
  - Fix error visibility: when **Re-translate** fails on an already-translated card, preserve existing translation AND render the error banner on both the card (`PostCardShell`) and any open `TweetDetailDialog` / `CustomItemDetailDialog`.
  - Full snapshot updates: `applyItemTranslation` explicitly sets `translatedText`, `quotedTranslatedText` (nullable), `summaryText` (nullable), `aiStatus: "succeeded"`, and `translationError: null`; for `quote_only` updates, it updates ONLY `quotedTranslatedText` while preserving `translatedText` and `summaryText`.
  - **Re-translate** entry points: in `WatchlistCardFooter` `⋯` dropdown menu AND in `DetailActionBar` inside `TweetDetailDialog` and `CustomItemDetailDialog` (when `hasTranslation` is true).

#### 4.4 Phase 4 Verification, Docs & Local Dev Handoff

- **Playwright L3 E2E & deterministic integration suite** (`e2e/translation-flow.pw.ts` + updated `e2e/tokens-settings-flow.pw.ts`) mocking local Magpie `/v1/models` and multi-turn `/v1/chat/completions` against the real isolated Worker + D1:
  1. Settings: save/read/clear cloud prompts (including legacy `>4000`-char prompt preservation while saving `windowHours`) + local Magpie URL/Key/Group persistence & live group refresh/test.
  2. No-key behavior: auto-translate silently skips; manual Translate button shows Settings guidance.
  3. Initial `load()` + infinite-scroll `loadMore()` auto-translate with live multi-turn card updates and D1 persistence across reload.
  4. Translated card Original/Translated toggle (`ArrowLeftRight`).
  5. Explicit **Re-translate** from `⋯` menu and Detail Dialog header for both `TweetCard` and `CustomItemCard` (including clearing stale `summaryText` when `summaryPrompt` is removed).
  6. Late `fxtwitter` referenced post preview (including arrival during `leased` state) + `quote_only` translation rendering.
  7. Stop button, filter switch, page navigation (`A -> B -> A` late ACK), StrictMode remount confirmation delivery, and `PUT` failure/retry/lost-response recovery.
  8. Keepalive overflow -> real page reload -> `pending-store` replay verification, two-tab concurrent re-translate conflict handling, and edited `contentVersion` rejecting stale pending record.
- Update `AGENTS.md`, `README.md`, and `docs/README.md` to reflect local Magpie translation and passive cloud storage (removing outdated cloud AI secrets/execution notes).
- Run common verification gate + isolated `bun run test:l2 && bun run test:l3` -> atomic commit #4 on local `main` (NO push, NO release).
- Restart local `bun run dev` (`https://xray.dev.hexly.ai`), confirm `0011` and `0012` apply atomically to Demo DB without resetting Demo state, verify live page loads cleanly, and hand off to owner for manual testing.
