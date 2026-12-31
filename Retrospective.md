# Retrospective

Historical incident narratives, including the retired v1 Next.js/vinext runtime. These are not current architecture instructions; use [AGENTS.md](AGENTS.md) for the active contract. Route cross-project lessons to global rules and deterministic checks to tests/hooks.

## Undated — migrated from the previous handbook

1. **JWT sessions don't persist users to SQLite** — NextAuth with JWT strategy stores user info in the token only, not in the `user` table. Business tables (`api_credentials`, `webhooks`) have FK constraints to `user(id)`, so INSERT fails with `SQLITE_CONSTRAINT_FOREIGNKEY`. Fix: `ensureUserExists()` in `requireAuth()` auto-creates the user row on first API call.

2. **E2E_SKIP_AUTH must bypass both middleware AND API auth** — The proxy middleware skip alone is insufficient. `requireAuth()` → `auth()` returns null without a real JWT cookie. Fix: `getAuthUser()` returns a deterministic `E2E_USER` when `E2E_SKIP_AUTH=true`.

3. **Non-JSON error responses crash client-side `res.json()`** — If a server route throws an unhandled exception, Next.js may return an empty body. Client code calling `await res.json()` on a non-ok response must be wrapped in try/catch to avoid cascading failures.

4. **Railway DOCKERFILE builder treats startCommand as exec, not shell** — When using DOCKERFILE builder, Railway's custom `startCommand` is executed in exec mode (not shell). Inline env vars like `PORT=7007 HOSTNAME=0.0.0.0 bun server.js` fail because `PORT=7007` is parsed as the executable name. Fix: remove startCommand entirely and rely on Dockerfile's `CMD` + `ENV` directives. RAILPACK builder runs startCommand in a shell, masking this issue.

5. **Next.js standalone requires HOSTNAME=0.0.0.0 in containers** — Without `ENV HOSTNAME=0.0.0.0`, Next.js standalone `server.js` binds to the container's internal hostname (e.g., `6783221ac502`), making it unreachable by Railway's reverse proxy. Always set `HOSTNAME=0.0.0.0` in the Dockerfile.

6. **`next dev` runs Node.js workers, not Bun** — Even when launched via `bun run dev`, Next.js dev server internally spawns Node.js worker processes. `require("bun:sqlite")` fails there. Fix: runtime detection `const isBun = typeof globalThis.Bun !== "undefined"` with `better-sqlite3` fallback. Same pattern used in surety and life.ai projects. Keep `serverExternalPackages: ["bun:sqlite"]` in `next.config.ts` to prevent webpack from bundling it.

7. **Bun test runner discovers `*.spec.ts` files globally** — Bun has no `ignore` config for test discovery. If Playwright tests use `*.spec.ts` naming, `vitest run` (or previously `bun test`) will load them and crash on `@playwright/test` imports. Fix: name Playwright files `*.pw.ts` and set `testMatch: "*.pw.ts"` in `playwright.config.ts`.

8. **`bunfig.toml` `coverage = false` overrides CLI `--coverage` flag** — Setting `coverage = false` in bunfig makes `vitest run --coverage` (previously `bun test --coverage`) silently skip coverage output. Fix: omit the `coverage` key entirely; bun defaults to off, and `--coverage` flag will work as expected.

9. **vinext RSC environment is pure ESM — `require()` is unavailable** — Unlike Next.js which supports CJS `require()` in server code, vinext's RSC runtime is strict ESM. Fix: use top-level `await import()` to eagerly load modules at module init time, keeping downstream functions synchronous.

10. **vinext passes params with null prototype across RSC boundary** — In Next.js 15+, dynamic route `params` is a `Promise` unwrapped via `use(params)`. vinext passes params as objects with null prototypes, which RSC serialization rejects ("Only plain objects can be passed to Client Components from Server Components"). Fix: use `useParams()` from `next/navigation` in `"use client"` components instead of receiving `params` as a prop.

11. **vinext `next/font/google` shim only exports ~20 common fonts** — Named imports like `import { DM_Sans } from "next/font/google"` fail because Rollup can't statically resolve names not explicitly exported. Fix: use default import `import googleFonts from "next/font/google"` then `const DM_Sans = googleFonts.DM_Sans` — the shim's Proxy default export handles any font name at runtime.

12. **vinext route handlers don't provide `nextUrl` on Request** — `next-auth` v5 expects `NextRequest` with a `nextUrl` property. vinext's route handlers pass plain `Request` objects. Fix: wrap handlers to convert `Request` to `NextRequest` before passing to next-auth.

13. **`CREATE TABLE IF NOT EXISTS` won't add columns to existing tables** — When adding new columns (e.g., `comment_text`) to `initSchema()`'s DDL, pre-existing SQLite databases silently skip the entire CREATE statement. Fix: add an explicit `ALTER TABLE ... ADD COLUMN` wrapped in try/catch after the CREATE block. SQLite lacks `ADD COLUMN IF NOT EXISTS`, so catching the "duplicate column" error is the standard pattern.

14. **TweAPI `userRecent20Tweets` endpoint was removed (404)** — The `/v1/twitter/user/userRecent20Tweets` endpoint documented in TweAPI returns 404 Not Found. It was used as a fallback when `userRecentTweetsByFilter` returned 400 for certain users. Fix: use `/v1/twitter/user/timeline` as the fallback instead — it accepts the same `{ url }` body and is a stable endpoint.

15. **vinext `useRouter()` returns a new object every render** — Unlike Next.js where `useRouter()` returns a stable reference, vinext creates a new router object each render. Putting `router` in `useCallback` deps causes the callback to rebuild every render, and if that callback is in a `useEffect` dep array, it triggers an infinite fetch loop → `ERR_INSUFFICIENT_RESOURCES`. Fix: store `router` in a `useRef` and read from `routerRef.current` inside callbacks. Same pattern applies to any rapidly-changing state (`members`, `fetching`) used inside `useCallback` that feeds into `useEffect` deps.

16. **`safeAddColumn` catch-all silently swallows migration failures** — The `try { sqlite.exec(alter) } catch {}` pattern intended to ignore "duplicate column" errors also swallows genuine failures (e.g., FK constraint issues, missing referenced tables). Fix: catch the error, check if `message.includes("duplicate column")`, and `console.error` anything else.

17. **NextAuth without adapter generates a new random UUID on every OAuth sign-in** — `@auth/core` intentionally sets `user.id = crypto.randomUUID()` in `getUserAndAccount()`, expecting an adapter to resolve identity via `getUserByAccount()`. Without an adapter, the same Google account gets a different `user.id` in each browser, after cookie expiry, or after sign-out/sign-in. The `user.email UNIQUE` constraint then causes `SQLITE_CONSTRAINT` on INSERT. Fix: `ensureUserExists()` resolves identity by email (which is UNIQUE and stable from Google), returns the canonical user with the database's original ID, so all sessions for the same email share one user record.

18. **ScopedDB migration: adapter + scoped pattern eliminates the root cause** — The proper fix for #17 is a NextAuth SQLite adapter (`auth-adapter.ts`) that resolves identity via the `account` table JOIN on `(provider, providerAccountId)`. Combined with `session: { strategy: "jwt" }` (must be explicit when adapter is present, or NextAuth defaults to database sessions), this gives stable user IDs across browsers. The `ScopedDB` class then binds `userId` at construction time, making row-level security "correct by construction" — every method auto-injects the `WHERE user_id = ?` constraint. The old `ensureUserExists()` and per-repository `userId` parameter passing are both eliminated.

19. **Middleware can't import bun:sqlite — lazy-load the adapter** — `proxy.ts` (middleware) imports `auth.ts`, and middleware runs in an edge-like environment that can't access `bun:sqlite`. Fix: lazy-load the adapter in `auth.ts` with `try { adapter = (await import("./auth-adapter")).SqliteAdapter(); } catch {}`. The adapter is only needed for sign-in/sign-up flows, not for session validation in middleware.

20. **Test variable naming: avoid `db` clash with drizzle instance** — When migrating tests to ScopedDB, using `const db = new ScopedDB(userId)` clashes with the drizzle `db` import from `@/db`. Fix: use `scopedDb` as the variable name in tests. For cross-user test scenarios, create separate instances like `const otherDb = new ScopedDB("other-user")`.

21. **E2E_SKIP_AUTH + ScopedDB needs `seedUser` with prior `getDb()`** — After replacing `ensureUserExists()` with the adapter pattern (#18), `requireAuth()` in E2E mode creates `ScopedDB("e2e-test-user")` but no user row exists (OAuth never runs). All writes fail with `SQLITE_CONSTRAINT_FOREIGNKEY`. Fix: call `getDb()` first (initializes the raw sqlite driver), then `seedUser(E2E_USER_ID)` before returning the ScopedDB. `seedUser` uses the module-level `sqlite` variable which is only set after `getDb()`/`createDatabase()`.

22. **Playwright strict mode + sidebar: locators match both sidebar link and main content** — `page.locator("a", { hasText: "To Edit" })` matches sidebar navigation links AND card links in main content (2 elements → strict mode violation). Fix: scope card locators to `page.locator("main a", { hasText: "..." })`. Similarly, `getByRole("link", { name: "Settings" })` matches "AI Settings" too → use `{ exact: true }`.

23. **Playwright tests sharing DB across files lose test isolation** — Playwright uses a single worker and a shared database (`xray.playwright.db`). Tests in `functional.pw.ts` create watchlists that persist into `smoke.pw.ts`, so "empty state" assertions fail. Fix: avoid fragile empty-state checks in smoke tests; check for always-present elements (header + "New" button) instead.

24. **vinext proxy + auth route double-consume ReadableStream** — vinext's proxy layer (`auth()` in proxy.ts) reads the request body for session validation. When the same request reaches the NextAuth route handler, `@auth/core`'s `getBody()` calls `req.text()` again on the already-consumed stream → `TypeError: Invalid state: ReadableStream is locked`. This breaks sign-in (OAuth callback POST) and sign-out (POST /api/auth/signout). Fix: `req.clone()` in `wrapHandler` alone is insufficient — by the time vinext passes the request to the route handler, the body is already consumed and `clone()` clones an empty body. The real fix is excluding all `/api/*` routes from the proxy matcher so `auth()` never touches their body. Non-auth API routes are already protected by `requireAuth()` in each handler, making proxy-level auth redundant. The cascade: proxy `auth()` → `toInternalRequest()` → `getBody()` consumes body → route handler gets empty body → CSRF token missing → `MissingCSRF`.

25. **vinext production hangs on POST body reads for Auth routes** — Two stacked bugs: (1) `new NextRequest(url, request)` drops method/body (POST→GET) → Auth.js `UnknownAction` → `/login?error=Configuration` → client `res.json()` on HTML (`Unexpected token '<'`). (2) Even with correct method, `req.text()` / `arrayBuffer()` / Auth `getBody()` **hang forever** on vinext HTTP Requests in production. Most APIs mask (2) because `requireAuth()` returns 401 before reading the body. Auth sign-in cannot. Fix: basePath `/api/xauth`; start Google OAuth with **GET** `/api/xauth/google` that synthesizes an internal POST Request (string body + `skipCSRFCheck`, same as next-auth server `signIn`); callback stays GET. Google Console redirect URI must be `https://xray.hexly.ai/api/xauth/callback/google`.

26. **next-auth `auth()` middleware wrapper always sees null session under vinext** — `auth((req) => …)` calls `reqWithEnvURL()` → `new NextRequest(httpsUrl, req)`. That constructor path drops/ignores the Cookie header, so `req.auth` is always null even after a successful OAuth callback that correctly sets `__Secure-authjs.session-token`. Symptom: callback 302 → `/` → proxy 307 → `/login` with no `?error=`. `/api/xauth/session` with the same cookie returns a valid user. Fix: stop using the `auth()` wrapper in `proxy.ts`; read the JWT with `getToken({ req, secret, secureCookie })` from the original request headers.

## 2026-09-22: Browser smoke used the daily development database

- **What:** The initial browser test run used Playwright defaults on ports 7007/37007 and created test fixtures in the daily local database. No production test writes were performed. Eight tests passed; one stale assertion expected ingest logs before opening the Activity panel.
- **Why:** The README test command was followed before checking the isolation restriction in the legacy project handbook.
- **Follow-up:** Preserve that restriction in AGENTS.md; use a separate local Worker and UI with explicit Playwright URLs for subsequent runs. Correct the Activity-panel interaction. Mock preview now has its own state-mock directory; the previous daily state is preserved.

## 2026-09-22: Integration verification overlapped source edits

- **What:** Channels browser verification observed a blank page while UI edits were still triggering HMR. A later L2 run returned 503 from an existing AI route while backend formatting was underway. All test mutations remained in isolated local databases.
- **Why:** The coordinator started acceptance runs before every contributor had handed off stable files. Hot reload was a plausible source of the transient failures; the failures were not treated as proof of a product defect or as successful verification.
- **Follow-up:** Wait for explicit stable handoffs before the final integration run. After edits stopped, all 14 L3 tests and all 23 L2 tests passed without weakening assertions. The test servers, marked temporary D1 store and task-owned panes were cleaned up.

## 2026-09-22: Management acceptance exposed test synchronization errors

- **What:** A new DELETE-then-PUT rejection test returned 501, and the reader history test restored the wrong report position after automatic first-report selection.
- **Why:** The raw HTTP helper wrote a DELETE body without Content-Length, leaving bytes to corrupt the next request on its reused connection. The reader test waited for a Markdown heading shared by both reports, then scrolled the previous article while the requested article was still loading.
- **Follow-up:** Frame every provided raw HTTP body using its UTF-8 byte length. Wait for the selected article's unique title and completed loading state before scrolling. Correct stale Settings-token and unscoped New channel selectors. All 28 L2 and 16 L3 tests subsequently passed; no authorization or reading-restoration assertions were weakened.

## 2026-09-22: Closing confirmation matched the next test click

- **What:** The first visual-refinement L3 run passed 15 tests; channel deletion timed out even though the channel had been deleted.
- **Why:** After cancelling, the test immediately located a global button named Delete channel while the closing confirmation still contained a button with that name. It clicked the fading confirmation action instead of reopening the dialog.
- **Follow-up:** Wait for the confirmation to unmount and scope its opener to the main content. All 16 isolated L3 tests then passed without retries.

## 2026-09-22: Release install serialized the local registry

- **What:** The release script committed and pushed v2.4.0 preparation with 493 mirror tarball URLs in bun.lock. Tag publication was interrupted before the tag reached GitHub, and that commit’s CI failed before deployment. Production had not changed.
- **Why:** The ambient Bun 1.4.2 runtime differed from the declared 1.3.14, and installation with a temporary registry wrote explicit mirror URLs. The release script committed immediately without validating the lockfile diff.
- **Follow-up:** Restore registry-neutral entries without changing package versions or integrity values, use the declared Bun runtime, and make the release script reject runtime mismatch and registry URLs before publishing. Continue through normal hooks and exact-commit CI; no published history or tags are rewritten.

## 2026-09-22: Pending article deletion competed with navigation

- **What:** Isolated browser acceptance found that finishing an article deletion could return the reader after the user had selected channel settings. No production data was touched.
- **Why:** The shared ViewModel outlived the page. Unmount invalidation alone did not cover the interval between the browser URL changing and React committing the new route.
- **Follow-up:** Invalidate article requests when leaving the reader and compare the current URL with the operation's source URL before navigating after deletion. Keep the delayed-delete browser regression, which exercises leaving before the response completes. Await persisted checkbox state explicitly in tag tests because assignments complete asynchronously.

## 2026-09-22: Release installation retained workspace versions

- **What:** Patch release preparation updated manifests to 2.4.1, but Bun 1.3.14 retained 2.4.0 in the lockfile's workspace metadata. Publication was stopped before any push. A lockfile-only install also retained those versions and serialized the local mirror URLs; that local output was discarded.
- **Why:** An unchanged dependency graph lets Bun reuse workspace metadata. A successful install does not prove first-party version consistency.
- **Follow-up:** Include bun.lock in the explicit release version targets and update all matching version fields before installation. Preserve dependency resolutions and integrity values, verify the frozen install, and continue through normal hooks before publishing.

## 2026-09-22: Tag popover missed its accessible name

- **What:** Isolated browser acceptance could not locate the inline tag editor as a dialog named Tags, although its visible title rendered correctly.
- **Why:** Basalt PopoverTitle is a heading; it does not automatically connect its ID to PopoverContent.
- **Follow-up:** Wire explicit title and description IDs with aria-labelledby and aria-describedby. The component assertion and isolated browser journey now require the accessible dialog name.

## 2026-09-22: Expanded Mock seed exceeded D1 statement limits

- **What:** Importing the expanded local catalog through Wrangler failed with SQLITE_TOOBIG; the in-memory SQLite fixture tests had passed.
- **Why:** More than 100 Markdown reports produced a 149 KiB SQL file. Splitting its VALUES statements was insufficient: the local D1 import also limits the complete SQL string, while Node SQLite accepts larger input.
- **Follow-up:** Reuse Markdown sections through compact SQL data tuples, keeping all generated report text unchanged and the complete seed below 90 KiB. Check both file and statement sizes, and validate the complete idempotent seed in local D1. Existing IDs and records remain intact; production is untouched.

## 2026-09-23: Full browser suite needs the development UI

- **What:** Channel mobile regressions passed against an isolated Worker serving built assets, but the broader data-mode journey failed because the build omits the development-only Mock/Prod controls.
- **Why:** The initial L3 harness matched the channel tests but not the full suite's development UI dependency.
- **Follow-up:** Run the full suite through a separate Vite port proxying the isolated local test Worker, with explicit browser/worker/ingest URLs and a verified test marker. Keep production-mode smoke checks distinct; never redirect tests to daily-dev data to recover missing controls.

## 2026-09-24: Read-state tests assumed an incomplete schema and response wrapper

- **What:** Focused read-state tests failed before exercising their assertions: the historical ordering test omitted the new migration, and a new route test treated the ingest response as a browser API envelope.
- **Why:** The ordering test applies a handpicked migration sequence; ingest returns a direct object while browser APIs return `data`.
- **Follow-up:** Apply the read-state migration before querying current repositories in the historical test, and assert the ingest status and direct response shape. Inspect manual migration fixtures and endpoint-specific response contracts when extending cross-layer tests.

## 2026-09-24: A read acknowledgement must preserve concurrent edits

- **What:** Review found that a delayed mark-read completion could restore the article snapshot fetched before an edit, or restore an article already deleted.
- **Why:** The acknowledgement initially spread the captured fetch response rather than the current ViewModel state.
- **Follow-up:** Change only the read flag on the still-selected current article. A deferred-response test now checks both editing and deletion before the acknowledgement completes.

## 2026-09-25: A partial dependency install broke local tool links

- **What:** Adding the CJK Markdown plugin through the Microsoft mirror installed the new dependency, but missing existing package versions left Turbo unavailable and serialized mirror URLs into the lockfile.
- **Why:** A successful metadata probe did not establish that the mirror held every pinned workspace dependency; Bun updated local links before the complete install succeeded.
- **Follow-up:** Inspect the full install result before running tools. Restore registry-neutral lockfile URLs without changing resolutions, then complete a frozen install through the allowed Tencent mirror. Verify the dependency diff and build before committing.

## 2026-09-25: New Mock report changed catalog assertions

- **What:** The first commit gate rejected the CJK fixture because the seed catalog test still expected 144 reports and the previous latest article.
- **Why:** Renderer checks covered the new example, but the seed's exact inventory assertions were overlooked.
- **Follow-up:** Update total, per-channel and ordering expectations together whenever adding seeded reports; retain the existing idempotency and collision checks.

## 2026-09-27: Local environment integration exposed lifecycle assumptions

- **What:** Native startup rejected fixture constants exported as Worker entrypoints. Review also found that stale caller metadata could skip a D1 cleanup marker check, a failed switch could publish its candidate early, and a streaming failure could escape the local gateway handler.
- **Why:** Static contracts and successful request tests did not exercise workerd exports, persisted ownership metadata, partial streams or shutdown during allocation. The first browser acceptance artifacts also used Playwright's disposable output directory.
- **Follow-up:** Keep provider exports to native entrypoints, compare persisted owner state, publish a switch only after cleanup succeeds, retain every allocated runtime until its cleanup completes, and await streaming pipelines. Native concurrent-state and gateway failure tests now cover these cases. Keep independent acceptance captures under `reports/`, outside Playwright's resettable output tree.

## 2026-09-27: Manual E2E must remain switchable

- **What:** The original shared rule locked every E2E session, so the owner could not leave an interactively selected E2E instance.
- **Why:** Locking was derived from the data mode rather than whether the launcher owned an automated test run. The owner clarified that only scripted E2E should be locked.
- **Follow-up:** Derive the immutable lock from the trusted `automated` startup option. Cover manual startup, selection, fresh reentry, preference persistence and draft protection separately from local/hosted automated lock enforcement. Environment browser checks now use the same exact external-media fixture helper as other specs; real APIs remain intact.

## 2026-09-27: Dashboard logs retain nullable watchlist references

The first real-SQL dashboard test incorrectly inserted an orphan watchlist ID.
The schema rejects that row and uses `ON DELETE SET NULL` when a watchlist is deleted.
The shared dashboard DTO now models that null explicitly, and the view shows
“Deleted watchlist” instead of a fabricated identifier. Regression setup creates
and deletes the parent through the real schema; read deletion behavior before
constructing historical-record fixtures.

## 2026-09-29: Enter must work while an article is loading

The managed CI reader journey failed after keyboard navigation because Enter
required a loaded article object, although the selected article ID and focusable
reading region already existed. The request completed later without restoring
the ignored input. Focus now depends on the selection and survives the real
response. The browser regression holds that response until focus is asserted.
Its setup first waits for the preceding selection and read-status refresh; URL
changes alone can precede React effects and coalesce rapid navigation.

The normal push hook then blocked the repair on the newly published
GHSA-3wwx-pv8p-q78v advisory. Miniflare pins Undici 7.29.0, so the existing
root override policy now selects the fixed 7.29.1 patch. Preserve the blocking
scanner and revalidate the real HTTP/browser harness after transport updates.

### 2026-10-01: Verify workspace release metadata after frozen install

Bun 1.3.14 reported a successful install after the patch version bump but retained old workspace version fields in the text lockfile. Frozen-install success alone does not verify first-party version synchronization. Compare every workspace name/version with its manifest before committing a release. The stale lock metadata was corrected in a separate commit before any release push or tag.

## 2026-10-02 - Browser overload mocks need static verification

The document-scroll helper's focused Vitest tests passed, but pre-commit rejected
its `window.scrollTo` mock: the overloaded browser method inferred the numeric
signature, making an object-property access unreachable to TypeScript. No broken
commit was created. The mock now explicitly accepts `number | ScrollToOptions`.
When testing overloaded DOM APIs, run the strict type lane as well as the focused
runtime tests; transpilation-only success is not type correctness.

## 2026-10-02 - Preserve nonmodal disclosure dismissal semantics

The first mobile action popover implementation always restored focus to its
trigger. Independent review identified that this overrides Radix's intentional
outside-focus dismissal behavior and can pull keyboard users back into the
control they are leaving. Manual restoration is now limited to an explicit
popover-to-dialog/navigation action; ordinary dismissal retains the library's
focus handling. An outside-focus regression test protects this distinction.

## 2026-10-02 - Recheck every flex sibling when changing scroll ownership

The first document-mode consumer smoke failed in both engines: the article
rendered but its containing island had zero height, so sticky navigation could
not stay visible. Computed geometry traced this to the unused `PageAside` host:
its `h-full shrink-0` remained beside the island after the wrapper changed from a
row to a mobile column, consuming all available height. Channel routes now omit
that unused host. Their own mobile article frames also use intrinsic flex bases
rather than carrying bounded-pane shrink-to-zero assumptions into document flow.
Do not repair sticky positioning with offsets until all ancestor and sibling
height/overflow constraints have been inspected. Long/short document and overlay
scroll regressions belong to the real consumer, not only the library example.

The broader reader regression also caught a paginated-list restoration race:
selection could trigger list refresh before the browser delivered the scroll
event from focusing the selected row. Capture the list's current offset at the
selection boundary before switching panes or fetching read-state updates; event
listeners alone are not a complete navigation checkpoint.

## 2026-10-02 - Registry propagation and temporary mirror lock entries

The published package's exact-version endpoint became visible before its install
index, so the first Bun install could not resolve 2.2.0. After verifying both full
and compact indexes, installation succeeded without republishing. Bun also wrote
the temporary mirror's tarball URLs into otherwise unchanged lock entries. Those
resolutions were normalized back to the existing registry-independent form; a
structural comparison confirmed only Basalt's package entry changed and a frozen
install passed. Check install metadata and lockfile scope before committing a
newly published dependency; an exact-version response alone is not install proof.

## 2026-10-02 - Keep local test commands independent of registry update checks

Final installed-version acceptance exposed a Wrangler 4.136.3 exit hang. Local
migration logs reported success in under two seconds, but the process remained
alive until the harness's unchanged 90-second deadline killed it. Inspection of
the installed CLI traced an unnecessary banner update-check HTTP request whose
timeout rejected without closing its socket on the blocked registry path. The
isolated environment now sets Wrangler's supported `WRANGLER_HIDE_BANNER=true`,
which skips that update check before creating it. No gate, timeout, authentication
check, database operation, or application behavior is disabled. An environment
regression asserts both the offline banner policy and credential isolation.

The root build's Turbo strict environment initially stripped both explicit
Wrangler controls, so prefixing the shell command alone did not reach the Worker
build. Its task now declares these two variables in `env`, preserving strict
filtering and correct cache keys. Verify the subprocess environment rather than
assuming a parent-shell setting reaches a build orchestrator.

## 2026-10-02 - Read acknowledgements must not restart position restoration

The release's Linux Chromium lane failed even though local interactive runs had
passed. Hosted-mode repetition reproduced it: delaying the automatic read-state
response let the reader reach 800px, then the metadata-only article replacement
restarted the restoration effect before the scroll event persisted that offset.
The page jumped to its old zero position. Restoration now depends on loaded
article identity/readiness and the scroll owner, not every article object update.
The existing resize observer still handles content layout. The browser regression
holds the real read request until after initial scrolling and verifies that its
acknowledgement cannot reset the position. The published v2.5.7 tag is preserved;
failed CI correctly prevented deployment while a corrective release is prepared.

Review then narrowed the fix further: same-article Markdown edits still need a
fresh restoration cycle for delayed image layout. The effect retains the Markdown
primitive as a dependency while excluding read-only metadata. The browser check
requires a successful read response and the refreshed list's read indicator to
clear before asserting position, then edits the same article to a gated tall image
and verifies that loading it restores the earlier offset. Hosted repetition of
this stronger case passes in Chromium and WebKit; negative controls are isolated
outside the working checkout.

## 2026-10-03 - Inspect action popovers as a complete composition

The first mobile reader action panel mixed an outlined small copy button with
default ghost actions, inherited oversized popover heading/description text, and
kept a decorative arrow. Functional and minimum-touch-target checks missed the
inconsistent borders, font sizes and text starts. The reader now selects an
arrowless popover and one shared action-row treatment, while other copy-button
callers retain their existing defaults. Browser geometry assertions compare every
row's border, font, padding, icon/text alignment and heading hierarchy. During
verification, strict build also caught a Playwright-only `exact` query option in
a Testing Library test; it was removed before committing. Runtime tests alone do
not validate a testing library's TypeScript API.

## 2026-10-03 - Resize the segmented rail with its touch targets

The mobile action footer raised every button to a 44px minimum but left Basalt's
segmented rail at its default 32px height. Its selected background correctly
measured the taller item and protruded beyond the rail. The existing screenshot
acceptance used hosted presentation, which hides the environment selector, and
button-only size assertions did not check containment. The local footer now lets
that rail size intrinsically with its items and existing padding. A dedicated
isolated E2E catalog explicitly shows local controls even in CI, checks all three
buttons and the selected indicator against the rail in both themes/mobile widths,
and confirms the ordinary desktop rail remains unchanged.
The first selector targeted the fieldset's `group` role instead of the inner
Radix `radiogroup`. Live DOM inspection and the failing containment regression
identified this before commit; the final selector is scoped to the documented
segment viewport and its actual radio group.

## 2026-10-14 - Reconcile terminal identity before controlling panes

The inherited Herdr context pointed at a different project's old pane while the
live X-Ray session had moved. Using `--current` created an empty helper shell in
the wrong tab. No command ran there; the owned shell was moved to the live X-Ray
tab after refreshing the agent inventory. Future orchestration must reconcile
inherited IDs with the current repository and live terminal identity before any
layout mutation, and use explicit validated IDs when they disagree.

The first token browser journey assumed a `Research` tag existed in every E2E
catalog. The managed suite deliberately starts with minimal state, so the picker
waited for a nonexistent tag; cleanup in `finally` then obscured the selector error
after the request context timed out. The journey now creates its own uniquely
named tag and asserts its visibility before interacting. Successful runs remove
their resources, while the harness owns failed-run store cleanup. Browser tests
must own every fixture they require and preserve the original failure evidence.
The mobile token fixture also uses a per-attempt UUID so a failed attempt's row
cannot collide with CI retry selectors before the harness cleans the store.

Review also caught token dialog focus restoration running before the modal focus
trap released. Both token surfaces now restore focus through `onCloseAutoFocus`,
falling back to Create when filtering or revocation removes the original trigger.
The browser regression checks Cancel, Escape, Save and Revoke, including a rename
that removes its own filtered row. Async tag checkboxes require a click followed
by an awaited checked-state assertion; Playwright's synchronous `check()` contract
does not fit a server-confirmed controlled checkbox.

The initial token counters used StatStrip's muted background, which is not a
Basalt content surface. They now follow the dashboard's StatCard bright surface,
verified in Chrome at desktop and narrow mobile widths in both themes. The
browser regression compares all three counter backgrounds with the semantic
bright token; choosing a library component alone does not prove its surface is
appropriate for the page hierarchy.

## 2026-10-14 - Verify live geometry after a Basalt major upgrade

Basalt 3.1.0 changes StatCard to a LayerCard surface and replaces old button
utility classes with semantic action classes. The initial dev inspection still
used Vite's pre-upgrade optimized package, so the server was restarted before
acceptance. Under the actual new package, surface selectors overrode ordinary
bright-background utilities and SidebarUser grew beyond the centered footer.
Explicit bright-token priority for primary statistics and their skeletons, plus
bounded user-row width, restore the intended hierarchy and avatar containment.
Browser regressions check these computed styles and bounds in both themes.
The copy-button test now checks current action-size classes instead of retired
text utilities. A first screenshot sweep also used redirected route aliases and
tried switching themes inside the immersive reader's hidden chrome; acceptance
now uses canonical routes and switches themes on the Tokens page before the sweep.
The full browser suite additionally exposed the wider island insets reducing the
three-column reader below its 440px content floor at 1280px. Reducing the side
columns' minimum, rather than the readable center or test threshold, preserves
that contract. Mobile overlay geometry now waits for the opening scale animation
to settle before comparing 44px touch targets; the desktop environment rail
expectation follows Basalt 3's documented 34px control size.
Lucide itself marks SVGs hidden from accessibility; the new heading regression
initially counted both that SVG and its decorative wrapper. It now asserts the
SVG's actual hidden semantics instead of assuming a single hidden descendant.
Basalt 3's ghost buttons also reserve a transparent one-pixel border. The reader's
borderless action menu explicitly removes it on its existing shared action class,
keeping identical row geometry and the original no-border contract.
The updated timing also exposed an existing read/pagination race: opening an
unread report refreshed the article list after its read mutation, invalidating a
concurrent Load more response. Read confirmations now update matching state and
refresh only the channel catalog; confirmed reads are preserved across in-flight
list responses. Deferred-promise tests exercise both completion orders instead
of hiding the race with browser sleeps.
The corresponding browser journey now waits for the channel catalog refresh,
not the intentionally removed article-list request. Switching mobile popovers
waits for the first popover to close so its closing focus restoration cannot
dismiss the newly opened one. Group selection retains a visible checkmark, and
the new layout regression checks island overflow as well as document overflow
in Chromium and WebKit.

## 2026-10-15 - Test spacing ownership, not just containment

The first Basalt 3.1 acceptance checked overflow and white statistics, but missed
footer insets and framework icon dimensions. An application-supplied
`data-collapsed="false"` still matched the package's collapsed presence selector;
the earlier width constraint only treated its overflow symptom. Remove competing
state attributes and let the component own them. Dead sidebar geometry constants
had tests that passed without exercising the rendered sidebar; replace those
checks with actual expanded/collapsed avatar coordinates, footer padding, island
insets and toolbar typography. Increased desktop island padding is a documented
package change, not a reason to shrink global control or layout tokens.

## 2026-10-15 - Measure table width after subtracting the sidebar

The initial Tokens DataTable composition used viewport breakpoints for its fixed
activity column. At 768px the remaining island was only 436px wide: the table
itself did not overflow, but identity cells collapsed and their children
overlapped. Document-level overflow checks could not catch that. Column visibility
now follows a named table container, with auxiliary details disclosed below the
identity when space is limited. Browser regression measures the identity cell's
minimum width and action reachability, not just the overall table bounds.

## 2026-10-15: Query pagination needs native SQL validation

The first browser query journey returned HTTP 500 because SQLite's compound
SELECT required an explicit result alias for the final ordering column. The
query now aliases its projected ordering fields and materializes only the
bounded ID/time page before joining content payloads. Native SQLite route tests
and the browser pagination journey cover the executed statement; TypeScript
checks alone cannot validate dialect-specific SQL behavior.

Independent review also caught a cryptographic boundary mistake: using the
stored Bearer hash for cursor HMACs lets the credential holder derive that key.
The final implementation generates a separate server-only 256-bit random key
per query token. A regression test signs a forged cursor with the Bearer hash
and requires rejection, and verifies that neither creation nor list responses
expose the signing key. An authentication verifier is not a server-only secret
against an authenticated caller.

## 2026-10-15 - Separate query selection from token authorization

The initial query-token implementation interpreted a multi-source authorization
grant as a request for a merged feed. Although tenant isolation and pagination
passed tests, the contract did not match the owner's per-watchlist/per-channel
consumption workflow. The tests reinforced the same mistaken interpretation.

The corrected contract requires exactly one watchlist or channel per request,
binds cursors to that source, and provides an authorized ID/name catalog. Token
grants remain the access ceiling. Missing/ambiguous selectors fail instead of
falling back to a combined feed. Future API work must distinguish permission
scope from request selection in concrete client examples before implementation,
and test independently authorized sources without combining their results.

The first local acceptance script used Playwright's separate request context
against the Caddy HTTPS origin; Bun did not trust its local certificate even
though Chrome did. It failed before fixture writes. The corrected script uses
same-origin browser fetch for fixture setup and the managed loopback descriptor
for agent calls. Do not disable certificate verification or alter machine trust
to make browser acceptance plumbing work.

## 2026-11-20 - Keep live ingest fixtures within the real time window

The Watchlist footer regression initially pushed canonical fixtures with their
fixed presentation date. Native ingest uses the real clock and rejected both
items before the page could render. Refresh top-level `created_at` when pushing
through native ingest, and assert accepted and rejected counts before opening the
UI. Keep fixed dates for seeded presentation fixtures.

## 2026-11-20 - Use Basalt's native compact action size

The first inline-action regression expected the Tailwind `size-8` class to
override Basalt's compact icon button. Its logical minimum and maximum size
kept it at 28px. Use the native compact preset, override only the touch minimum,
and verify the computed size rather than relying on a utility class name.

## 2026-11-20 - Run formatter unit tests before browser checks

The table timestamp browser checks passed, but the staged unit suite still
expected `10d ago` from the long formatter. Run the focused formatter test
first and update every assertion for the changed style, leaving other styles
untouched.

## 2026-11-20 - Keep address helpers used by copyable guides

Removing the standalone ingest address initially removed the import still used
to build token guides. Search all references before removing a display helper,
and verify the copied guide still targets the current environment.

## 2026-11-20 - Format generated release notes before committing

The v2.8.7 release stopped at the index gate because generated Markdown omitted
blank lines after section headings. Generate formatter-compliant notes rather
than bypassing the hook, and pass the dry-run notes through the Markdown formatter
before publishing.

## 2026-11-20 - Keep growing chart legends outside the plot budget

The first per-channel chart left its wrapping legend inside ChartFrame's fixed
height. At 320px the legend consumed most of the plot. Give the plot its own
responsive height and allow the frame to grow with the legend; check the real
SVG bounds with the rich catalog at the narrowest viewport.

## 2026-11-21 - Tag releases must wait for CI on the pushed commit

Releases `v2.8.7`, `v2.8.8` and `v2.8.9` produced failed `Release` runs on
`push.tags` (run `44679918238`), each with
`Release source error: No successful .github/workflows/ci.yml run on main for <sha>`.

**Root cause:** `scripts/release.ts` pushed the release commit to `main` and
immediately created and pushed the tag `vX.Y.Z` without waiting for the `CI`
workflow. The `Release` workflow's `push.tags` trigger then ran while `CI` had
been executing for only seconds, and `base-ci`'s `release-source` check
fail-closed: it resolves the tag's commit SHA and requires a _successful,
completed_ `ci.yml` run on `main` for exactly that SHA.

**Why `workflow_run` succeeded while `push.tags` failed:** `release.yml` also
triggers on `workflow_run` of `CI` with `branches: [main]`. That path carries
the completed CI run as its source, so it satisfies `release-source`; the
`push.tags` path has no such run yet and fails closed. `v2.8.9` was in fact
deployed successfully by the `workflow_run` path (run `44680696317`) — the
failed tag run left a red `X` on the tag, not a broken deployment.

**Follow-up:** the release script now gates tagging on proof. It requires an
authenticated `gh`, resolves the pushed commit SHA, and waits for a successful
`CI` run on `main` for that exact SHA (5 min registration budget, 25 min watch
budget, 10 s poll, 30 s per-call timeout) before creating and pushing the tag
and creating the GitHub release. Any failed, cancelled, mismatched or timed-out
run aborts the release without creating a tag, so an unproven commit can never
be tagged. `scripts/release.test.ts` covers the gate: registration polling,
in-progress polling, identity mismatch (commit/branch/event/workflow),
verification errors, non-green conclusions and both deadlines.

## 2026-11-22 - Upgrade base-ci to v2026.16 for release source resolution

Releases `v2.8.7`, `v2.8.8` and `v2.8.9` failed on `push: tags` (run
`44679918238`) with
`Release source error: No successful .github/workflows/ci.yml run on main for <sha>`.

**Primary cause — client-side tag race (fixed in PR #678):** `scripts/release.ts`
pushed the release commit and immediately created and pushed the tag, so the
`Release` workflow ran while `CI` had been executing for seconds and
`release-source` fail-closed. The release script now waits for a successful
`CI` run on `main` for the exact pushed commit before creating and pushing the
tag. That fix is what made the `push: tags` path reliable.

**This change — upstream hardening:** `nocoo/base-ci` `v2026.15` resolves the
release source with
`/actions/workflows/ci.yml/runs?head_sha=<sha>&status=completed&per_page=100`.
GitHub's Actions API frequently answers that combination with `total_count: 0`
even when a completed run exists, so the query itself was a trap for every
consumer — a completed CI run could be invisible to `release-source`.
`nocoo/base-ci` `v2026.16` (`6424d395d36a815d931f10e557762eb635d511c0`) drops
`&status=completed` and relies on `assertTrustedRun` plus the follow-up
`GET /actions/runs/{id}` proof check, which removes the pitfall without
weakening the fail-closed verification. Every `nocoo/base-ci` pin in
`.github/workflows/quality-slots.yml` and `.github/workflows/release.yml` now
points at that revision. The reusable `deploy-worker.yml` input contract is
unchanged between the two revisions, so `release.yml` keeps
`expected-workflow-path: ".github/workflows/ci.yml"`,
`expected-workflow-name: "CI"` and
`required-quality-check: "quality / Z1: Gate"`.

**Upstream status of the pinned revision:** `v2026.16`'s own CI has one failing
run — `Self Test — ssh-deploy` (run `44741457393`, job `ssh-deploy smoke
tests`). That is the provider's SSH deployment self-test; xray deploys a
Cloudflare Worker through `deploy-worker.yml` and never touches the SSH path,
so the failure is irrelevant here.

**Follow-up:** `scripts/release.test.ts` audits the contract instead of leaving
it in prose. Every `nocoo/base-ci` reference in `.github/workflows` must be a
full-SHA pin to the audited revision, must carry the matching version marker,
and no stale or unpinned reference may remain; the reference count is pinned to
exactly 8 (1 deploy workflow plus 7 quality-slot actions) so a dropped or
half-migrated action cannot slip through. The deploy workflow pin and the
expected workflow path and name (matched against the constants the release
script waits for) are checked, and the required quality check is derived from
the workflows instead of hardcoded: the caller job `quality` in `ci.yml` must
not rename itself, and the `gate` job in `quality-slots.yml` must be named
`Z1: Gate`, so the displayed check is `quality / Z1: Gate` and must equal the
`required-quality-check` the deploy workflow receives. The gate job key was
renamed from `z1-gate` to `gate` to match that contract; the displayed check
name is unchanged. Bumping base-ci now fails the release test until the
contract is re-audited.

## 2026-12-16 - Deleting .gitleaks.toml broke pre-push and CI secret scans

Commit `9818dc8` removed `.gitleaks.toml` during dead-code cleanup, which broke `gitleaks detect` in `.husky/pre-push` and CI `G1: Secrets` on test fixtures and `.alma-snapshots/`. Always run `gitleaks detect --no-banner --source .` before deleting root dotfiles or allowlist configurations.

## 2026-12-17 - workerd fetch redirect:error and Basalt Dialog surface overrides

`v2.8.11` shipped `resolveXVideoRoute` with `fetch(..., { redirect: "error" })`. Unlike Node (used by L1 unit tests), Cloudflare `workerd` with `compatibilityDate: "2026-08-08"` throws `TypeError: Invalid redirect value` unless `fetch_redirect_error` is enabled; the route silently caught the error and L2 only tested `400` validation. Follow-up: use `redirect: "manual"` with `!upstream.ok`, emit structured `console.warn` on errors, and test the real `workerd` fetch path through `fixtures/providers.ts` in L2. In `MediaLightbox`, Basalt's `[data-basalt-surface-root]` and default `size="md"` (`sm:w-basalt-96`) overrode Tailwind classes, and `VideoFallback` sat beside `<img>` in a flex row instead of inside an `absolute inset-0` centered layer; explicit inline surface/viewport overrides and absolute centering fixed both.

## 2026-12-31 - `bun run fmt` fell back to `/usr/bin/fmt` and hung

Running `bun run fmt` when `package.json` defines `format` / `format:write` (not `fmt`) made Bun fall back to executing `/usr/bin/fmt`, which blocks forever reading stdin. Always invoke `bun run format:write` / `bun run check` (or `bun fmt --no-script` directly) and verify script names in `package.json`.
