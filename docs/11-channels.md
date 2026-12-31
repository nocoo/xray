# Channels

## Accepted scope

Channels collect Markdown reports from authenticated producers. Channels appear below Groups in the sidebar. A key belongs to exactly one channel; a channel can have multiple named keys. Markdown and metadata are stored in D1. Images remain HTTPS links loaded directly by the reader; there is no upload, proxy, or image storage for channel content.

The browser uses Access authentication. Producers use the canonical `https://xray-ingest.worker.hexly.ai` host and Bearer authentication. Browser routes remain unavailable on the ingest host. Channel tokens use the unified orthogonal token model (`articles:read`, `articles:write`, `articles:update`, `articles:delete`) scoped to `"all"` or selected channel IDs.

## API contract

Browser responses use the existing `{ success: true, data: ... }` envelope. Identifiers are positive integers. All queries and mutations are tenant scoped.

| Method | Path | Request / data |
| --- | --- | --- |
| GET | `/api/channels` | `Channel[]` |
| POST | `/api/channels` | `{ name, description? }` / `Channel` |
| PUT | `/api/channels/order` | `{ ids: number[] }`, complete unique tenant-owned set / ordered `Channel[]` |
| GET | `/api/channels/:id` | `Channel` |
| DELETE | `/api/channels/:id` | `{ deleted: true }`; cascades reports |
| PATCH | `/api/channels/:id` | `{ name, description? }` / `Channel` |
| GET | `/api/channels/:id/articles` | Query `date_from=YYYY-MM-DD`, `date_to=YYYY-MM-DD`, `q`, `tag_ids=<comma-separated ids>`, `before=<article id>`, `limit` (default 30, max 100); `ArticlePage` |
| GET | `/api/channels/:id/articles/:articleId` | `ChannelArticle` |
| GET | `/api/channels/:id/articles/:articleId/link-preview` | Query `url`, a link in the stored report / `LinkPreview` |
| PATCH | `/api/channels/:id/articles/:articleId` | `{ title, report_date, markdown, summary?, author? }` / `ChannelArticle`; source and external ID stay fixed |
| DELETE | `/api/channels/:id/articles/:articleId` | `{ deleted: true }` |
| GET / POST | `/api/tokens` | Unified token list / create (`ManagedToken & { token: string }`) |
| PATCH / DELETE | `/api/tokens/:id` | Update token metadata/scopes/resourceScope / revoke (`{ revoked: true }`) |
| PUT | `/api/tokens/:id/tags` | `{ tagIds: number[] }` / `Tag[]` |
| GET / POST | `/api/tags` | List / create `{ name }`; shared tenant tag catalog |
| PATCH / DELETE | `/api/tags/:id` | Rename `{ name }` / delete associations without removing resources |
| PUT | `/api/channels/:id/tags` | `{ tagIds: number[] }` / `Tag[]` |
| GET / POST | `/api/v1/ingest/articles` | List (`articles:read`) / create (`articles:write`); single-channel tokens default to bound channel, multi/all require `?channelId=<id>` |
| GET / PATCH / DELETE | `/api/v1/ingest/articles/:articleId` | Scoped article read/update/delete (`articles:read|update|delete`) |
| GET / POST / PUT / PATCH / DELETE | `/api/v1/admin/channels*` | Site Admin channel management (`channels:manage`), including `GET /api/v1/admin/channels/:id` |

```ts
type Tag = { id: number; name: string };
type Channel = {
  tags: Tag[];
  id: number; name: string; description: string | null;
  createdAtMs: number; articleCount: number; sortOrder: number;
  activeKeyCount: number; latestReportDate: string | null; lastReceivedAtMs: number | null;
};
type ChannelKey = {
  tags: Tag[];
  id: number; channelId: number; label: string; tokenPrefix: string;
  createdAtMs: number; lastUsedAtMs: number | null;
};
type ArticleInput = {
  external_id: string; title: string; report_date: string;
  markdown: string; summary?: string; author?: string;
};
type ChannelArticleSummary = {
  id: number; channelId: number; externalId: string; title: string;
  reportDate: string; summary: string | null; author: string | null;
  sourceLabel: string; createdAtMs: number; tags: Tag[];
};
type ChannelArticle = ChannelArticleSummary & { markdown: string };
type ArticlePage = { items: ChannelArticleSummary[]; nextCursor: number | null };
```

The key, not request fields, determines the tenant and channel. Capture the source label at submission. Uniqueness is `(channel_id, external_id)`; an identical retry returns the original record, while different content returns 409 and never replaces a report. A different key must not impersonate the original source on a duplicate. Dates are valid calendar dates, independent of receipt timestamps and watchlist rolling windows. Sort by `report_date DESC, id DESC`; cursor lookup and date filters preserve that order. Required limits: title 240 characters, external ID 160, summary 1000, author 120, Markdown 512 KiB UTF-8, total body 1 MiB. Plaintext keys are one-time-only; hashes and revocation reuse existing token infrastructure.

## Management

`/channels` is the management page, linked immediately above Settings. Dynamic reading links remain below Groups. The page provides creation, search, report/token totals, latest report dates, and keyboard-accessible up/down ordering. Sort order is stored per tenant and applied to the sidebar. New channels append to the end; full-set ordering and its response run in a single D1 transaction, rejecting stale or cross-tenant sets without partial writes.

`/channels/:channelId/settings` contains the editable name/description, channel tags, channel statistics, a **Manage channel tokens** shortcut to `/tokens?channelId=:channelId`, and copyable submission examples. Replace the literal `YOUR_CHANNEL_TOKEN` placeholder before submitting. Deleting a channel requires confirmation and cascades its reports; revoking a token keeps existing reports. Global Settings contains account and Local Magpie configuration. The dedicated `/tags` page and `/tokens` page both live in the Settings sidebar group; `/tokens` manages all active Query, Watchlist, Channel, and Site Admin tokens in grouped tables, each with credential-free copyable agent instructions, shared search, channel filter prefill, prefixes, orthogonal scopes, resource scope pickers, tags, and usage metadata (see [Query tokens](16-query-tokens.md)). Closing the creation dialog clears its one-time secret. Renaming a token changes future submission source names without altering historical report source labels.

Every content page uses Basalt `PageHeader` with a title and description, except mobile Channel reading/list routes where one compact sticky Basalt `AppHeader` replaces duplicate chrome while desktop retains `PageHeader`. Use Basalt dialogs for resource creation/editing and confirmation; inline tag assignment uses its Popover. Primary reading content uses the brightest Basalt surface (`LayerCard.Well` / `--basalt-bright`), with secondary panels, lists, action bars and page chrome progressively dimmer in both themes. The same surface hierarchy applies to watchlist content and dashboard metrics.

Token tables show relative creation and last-used times. Hovering a timestamp reveals `YYYY-MM-DD HH:mm:ss` in the browser's local time zone; assistive technology also receives the full timestamp.

## Tags and report editing

The Tags page provides a bright responsive catalog, name search and sorting, six palette filters with real counts, and Basalt creation/rename dialogs and deletion confirmation. Long names truncate within the catalog and remain fully editable in the dialog. Tag names are trimmed, unique per tenant, and limited to 64 characters. Channels and individual active tokens each support up to 20 tags. Their plus controls open a compact Basalt Popover for selection and creation. Tag creation and assignment are separate requests: if assignment fails, the created tag remains available for selection. Deleting a tag removes its channel, token and watchlist-member associations but keeps all resources.

Tags use the installed Basalt `TagBadge` FNV-1a name hash and its slate, blue, violet, teal, amber and rose palette. The trimmed name is the hash key; renaming can change the color. All matching labels use the same light/dark palette. No manual color picker is offered in this feature.

Article summaries and details expose `tags: Tag[]`: a live union of channel tags and source-token tags, deduplicated by ID and sorted by name, then ID. Revocation preserves the token association; renaming/deleting tags updates existing articles. Tags appear only beneath the open article title, with no duplicates in the page toolbar or article list. No additional migration or stored snapshot is needed.

Migration `0005_channel_tags.sql` adds indexed join tables. Association replacement validates the resource and every tag against the authenticated tenant in the same D1 batch. Invalid sets leave prior associations intact. Browser routes alone can administer tags or reports; ingest keys gain no management permissions.

Reader PageHeader actions include outlined edit/delete icons for the selected article. Editing opens a Basalt Markdown dialog; cancellation leaves the stored article untouched and save errors preserve the draft. Deletion uses a Basalt confirmation dialog, refreshes statistics and selects the first remaining report. List shortcuts pause during editing or confirmation. Title, report date, Markdown, summary and author are editable; source, external ID and receipt time stay fixed. Producer retries still compare against stored content and cannot overwrite browser edits. Physical deletion releases the external ID, so a producer can submit that report again.

## Reader

Routes: `/channels/:channelId`, `/channels/:channelId/articles/:articleId`. Entering a channel selects its first report after the matching list loads; explicit article links stay selected. On desktop, the list and document scroll independently. Below 768px, the visible list or article uses native page scrolling with one compact sticky navigation bar and an edge-to-edge reading surface; no fixed-height article viewport. On narrow screens, show one pane at a time. URL navigation preserves the channel, combined filters and selection; session-local reading positions restore on back/forward and reload. New requests cannot overwrite a later navigation. Loading or errors must not erase an already open report.

The list toolbar combines keyword search with a Basalt filter Popover for inclusive date ranges and up to 20 tags. Filters are applied server-side before cursor pagination: dates, keyword and tags combine with AND, while selected tags match ANY tag in the live channel/source union. Keywords are literal title/summary/Markdown substrings, trimmed and limited to 200 characters; SQLite ASCII case folding applies, and non-ASCII text matches literally. Date endpoints may be open; reversed or invalid ranges fail validation. Tag IDs are deduplicated positive safe integers. Changing filters selects the first matching report; on mobile the list and filter focus remain visible. Editing a report out of the active results selects the first remaining match. Reading positions and bounded page restoration are scoped to the complete filter query. Popovers scroll within the available viewport height.

Use Basalt controls and existing theme tokens. Render GFM with `react-markdown` and `remark-gfm`, without raw HTML or MDX. Images accept only HTTPS external URLs, retain aspect ratio, lazy load and show alternative text on failure. Tables and code scroll within the document. Links use safe protocols and new-tab isolation.

The article byline shows the calendar report date (`YYYY-MM-DD`) and a clock icon with the receipt timestamp (`YYYY-MM-DD HH:mm:ss`) in the reader's local time zone. Article lists and date filters still use the report date.

Typography follows Kami and GeekHub: Chinese `TsangerJinKai02`, English Charter, 18px body, 1.65 line height, maximum prose width 1020px, or full available width. Interface text stays sans serif; code stays monospace. Reuse GeekHub's local WOFF2 subsets and preserve its font notice; these font assets are not MIT licensed. Provide serif/sans, size and width preferences. PageHeader places outlined Lucide controls for font, size, width and channel settings in one row at the top right; date controls live in the list filter Popover, with no floating reader toolbar. Keep the title and byline compact without reserved toolbar clearance. PageHeader supplies the page title and subtitle. Channel management and settings use the brightest Basalt surface for statistics and restrained Lucide accents for titles, metrics and sections.

Below 768px, a single 52px Basalt `AppHeader` shows return-to-reports (navigation in list mode), the truncated channel name, Reading settings and More actions. Typography controls live in the reading-settings Popover; copy/edit/delete, related links, channel settings, global navigation, theme and local environment controls remain available through the actions Popover. Touch targets remain at least 44px; text entry uses at least 16px to avoid mobile focus zoom. Channel description appears only in the list context. The article title, tags, metadata and related links scroll with the page. Browser back/forward reopens the routed article even after returning to the report list; filter navigation keeps the list visible. Current scroll-owner checks prevent breakpoint clamping from overwriting reading positions. Modal close restores the appropriate current-layout trigger. See [immersive reading](14-immersive-mobile-reading.md).

Keyboard: J/K and list Up/Down select articles, Enter focuses the document, Escape returns focus to the list (and returns to it on mobile). Preserve native document scrolling. Ignore input fields, contenteditable, IME composition, modifier combinations, dialogs and menus. Background UI updates preserve selection and scroll.

## Related links

The reader extracts unique HTTP(S) links from its GFM syntax tree, including autolinks and reference links. Fragment-only differences collapse to one source; code and standalone image URLs are excluded. A named link supplies the card label. Browser-authenticated preview requests must name an existing article owned by the current tenant and a URL still present in its Markdown. Ingest tokens cannot access this route.

Cards show the source hostname, title, description and external image from Open Graph or Twitter metadata, with HTML title/description fallbacks. Metadata is plain text. Images load directly from HTTPS origins with no referrer, upload, storage or image proxy. Unavailable previews retain the original link and label. The UI lazily requests visible cards, limits concurrent requests to three, and cancels stale requests when the article changes.

The Worker fetches public HTTPS pages only, rejects credentials, nonstandard ports, IP literals and local/reserved hostnames, and checks public A/AAAA answers before each hop. It follows at most three redirects, allows five seconds for the fetch pipeline, and bounds HTML to 512 KiB. DNS validation complements Cloudflare Workers public egress isolation; this code does not pin DNS addresses and must not be moved to a private-network runtime without equivalent egress controls. Cache API entries use a tenant-and-URL hash with a 15-minute TTL; browser responses remain private/no-store. No D1 migration is required.

Related links open by default beside the document in both standard and full-width reading. Above 920px of content width, both side panels share a responsive 240–345.6px token-based width, keeping the central document wider, with matching rounded borders, aligned headings and subdued Basalt count badges. The three cards share one top edge with a 12px gap, independently scrolling content, quieter side surfaces and the brightest central document. At 920px or below, the report list and reading view alternate; links stay beside the document until content width reaches 560px, where they follow the article in its natural scrolling flow. Mobile viewport widths below 768px always stack links after the article. Links never use an overlay or drawer.

The panel close button returns focus to the header link icon, which reopens it and includes the source count in its tooltip. Closing releases its width on desktop or its height below the article; transitions respect reduced-motion preferences. Hidden links remain inert, retaining loaded previews for reopening. The manual choice survives article navigation within the reader; reloading starts expanded. Reader shortcuts do not intercept interactions inside the related-links panel.

Empty lists and documents use centered Basalt empty states with Lucide icons. Copy distinguishes a channel awaiting its first report from filters with no matches; failed requests offer retry actions. Unavailable link-preview metadata preserves the extracted source label and URL rather than hiding the link.

## Delivery checklist

Historical v2.4.0 delivery evidence, recorded 2026-09-22. The Mock setup below has
been replaced by the managed environment runtime described in Verification.

- [x] Shared contracts, D1 migration, channel/key/ingest routes and L1 tests.
- [x] Sidebar, management UI, Markdown reader, keyboard/position behavior and L1 tests.
- [x] Canonical ingest hostname across local configuration, scripts, tests and docs (`691dbe4`, pre-commit checks passed).
- [x] Mock channel reports with representative Chinese Markdown (two channels, seven reports, revoked fixture keys; idempotent seed check passed).
- [x] L2 real HTTP authorization, idempotency and pagination coverage (23 tests passed, 51/51 routes, local-only).
- [x] L3 isolated browser workflow, Chinese font, responsive layout and keyboard checks (14 tests passed, including three Channels journeys).
- [x] Review, quality gates, atomic commits and Caddy preview.
- [x] Production domain/migrations/Worker deployment and authenticated read-only verification with v2.4.0.

## Management revision

- [x] Dedicated management/settings pages, named channel tokens, deletion, persistent ordering and statistics.
- [x] Automatic first-report selection, header-aligned reader preferences, 1020px/full-width control, shared page titles and aligned watchlist tabs.
- [x] Isolated L2/L3, desktop/mobile visual review, final commit gates and Caddy preview.

## Production cutover

The v2.4.0 production workflow applied `0003_channels.sql` and `0004_channel_sort_order.sql` before deploying Worker code. The canonical machine hostname has a valid TLS certificate and requires Bearer authentication without an interactive Access login. Browser Access protection and the ingest route allowlist remain enforced. The local producer’s `XRAY_INGEST_BASE` now uses the canonical hostname; its existing token and mode 0600 are unchanged. No local crontab or LaunchAgent entry references Xray. The retired ingest hostname is not a compatibility path.

## Verification

Current runtime guidance (2026-09-27): run the existing lint, strict typecheck, coverage and build gates. `bun run test:l2` owns a fresh native E2E Worker and the route inventory gate. Install Chromium with `bun x --no-install playwright install chromium`; `bun run test:l3` builds and owns a separate E2E gateway/Worker, signed fixture identities, generated configuration and cleanup. Both launchers reject inherited production credentials; never target Prod or daily Demo. Preview the application in Chrome through `https://xray.dev.hexly.ai`. See [6DQ](06-testing-6dq.md) and [local environments](12-local-environments.md). The dated results below describe earlier revisions, not verification of this runtime.

Verified locally on 2026-09-22 after the management revision:

| Package | Tests | Statements | Branches | Functions | Lines |
| --- | ---: | ---: | ---: | ---: | ---: |
| Shared | 167 | 98.26% | 96.16% | 100% | 99.17% |
| Worker | 354 | 98.66% | 95.67% | 97.56% | 99.73% |
| UI | 146 | 99.54% | 97.12% | 99.53% | 99.86% |

All 667 unit tests passed with unchanged coverage configuration and thresholds. Removing the retired global token UI also removed its unused API/VM and three tests. Strict typecheck, lint and the complete production build passed. Biome reports an existing schema-version information message; Vite reports a bundle-size warning. Dependencies are unchanged from the original delivery, whose OSV scan found no issues across 496 packages.

L2 passed 28 real HTTP tests and the 53-route inventory. Coverage includes full-set ordering, concurrent creation, atomic failure, cross-tenant isolation, statistics, key revocation, and cascading channel deletion. The raw HTTP test helper now frames request bodies with Content-Length, including DELETE bodies.

L3 passed all 16 browser tests with explicit ports 17007/28787 and a verified temporary test-marked D1 store. Channels journeys exercise dedicated management, profile editing, persistent sorting, confirmation/cancellation, deletion, named tokens, clipboard examples, automatic first-report selection, Chinese font glyph rendering, Markdown safety, keyboard/focus, date filters, history restoration and width persistence. Desktop and 390px/320px reader geometry checks cover toolbar/title clearance and viewport overflow. Management/settings and watchlist headers were also visually inspected on desktop and mobile.

Implementation commit: `7fe7bd7`. Its pre-commit lint, strict types, all four coverage floors and staged secret scan passed. The test servers, verified temporary test store and task-owned panes were removed. The daily Mock stack was restarted with migration 0004, and Google Chrome opened `https://xray.dev.hexly.ai/channels`. A read-only Caddy smoke check confirmed management, automatic selection of the first report and channel settings with no page errors or mutation requests. This management verification preceded the v2.4.0 cutover recorded below.

### Visual refinement

The header icon row, bright statistics and Lucide accents passed all 16 isolated L3 tests on 2026-09-22. Checks include font family/size limits and persistence, full-width persistence, mobile return navigation, and consuming Tooltip Escape before the reader shortcut. A read-only Chrome preview through Caddy verified light/dark surfaces and 1440px/320px layouts with no page errors, horizontal overflow or API mutations. The management metrics remain aligned when their labels wrap.

### Production verification — v2.4.0

Initial production revision `064df47121ae36ac3d0a5a0928e67fb798695a61` passed [CI 35668087656](https://github.com/nocoo/xray/actions/runs/35668087656) and [deployment 35668162464](https://github.com/nocoo/xray/actions/runs/35668162464). Worker version `ec8e5733-2429-4725-b73a-9be9c375b30b` reports 2.4.0. Remote D1 lists all five migrations and no pending migrations; schema checks confirmed channels.sort_order, push_tokens.channel_id and channel_articles. Browser and ingest health checks report healthy environment and D1. The existing producer key reads all six watchlists through the new ingest hostname. Production validation performs no content mutations. The corrected release lockfile has no mirror URLs, and release preparation now rejects a mismatched Bun runtime or serialized registry URLs.

### Local tags and article management — 2026-09-22

Implemented browser-only inline article editing/deletion, Settings tag CRUD, channel/key assignments, inline tag creation and deterministic Basalt name colors. Watchlist member badges use the same palette. Token tag editors span the table width on narrow screens. Pending deletion respects navigation away from the reader.

Validation: 684 unit tests (shared 167, Worker 357, UI 160), unchanged coverage scope and all four metrics above 95%; shared S98.26/B96.16/F100/L99.17, Worker S98.54/B95.67/F97.01/L99.69, UI S99.58/B97.26/F99.59/L99.87. L2 passed 30 real HTTP tests with 59/59 routes covered. The final isolated L3 run passed all 19 tests with two workers and no retries; the delayed-deletion navigation regression also passed three consecutive runs. Strict types, lint and production bundle checks passed, with the existing bundle-size warning.

Migration 0005 is applied to the local Mock store only. A read-only Caddy preview verified Settings, the reader, and the inline editor at desktop and 320px widths, without script errors or mutation requests. This revision does not publish a release or change production D1/Worker.

### Local reading, tag catalog and Mock expansion — 2026-09-22

The Tags catalog now has a compact six-color filter with actual counts, name search/sorting, aligned bright tiles, truncated long names and standard Basalt creation/rename/deletion dialogs. Related-link previews are integrated with standard/full-width reading, inline mobile reading and keyboard focus. Header mode labels are **MOCK** / **PROD**.

The idempotent local seed contains 14 channels, 45 tags, 140 reports and 50 named fixture tokens (33 active and 17 revoked). Each channel has at least eight reports; R&D has 33 for pagination. There are 134 distinct Markdown bodies, covering multilingual and long labels, source/channel tag overlap, no tags, multiple source states, long/short text, tables, tasks, code, external images, reference links and missing previews. Fixture tokens have deliberately unusable hashes. Stable IDs and ownership checks preserve edited/user-created resources. The original empty-channel placeholder is renamed only when its original name and description both match. Compact SQL tuples keep the seed below the local D1 SQL size limit without shortening report content.

The same catalog now includes 13 watchlists with 108 members and 236 timeline items, plus 13 groups with 106 members and 59 ingest logs. Every watchlist contains at least eight members and 16 items; every group contains at least eight members. Fictional X and custom sources cover untagged and multi-tag members, replies, quotes, reposts, photos, video/GIF, long text, external source URLs and all four AI states. Shared handles exercise group-copy deduplication; ingest totals include accepted, deduplicated and rejected samples. New watchlists disable automatic translation and require no live credentials. All 208 added canonical payloads pass strict parsing; repeat imports preserve user edits and preferences. Native local D1 import succeeded, and the Caddy API confirmed these counts while the dev server remained running.

Validation: 809 unit tests passed (170 shared, 461 Worker, 178 UI), including native workerd HTML parsing and the bounded SQL fixture. Strict types, lint and production build passed; the existing Vite bundle-size warning remains. Coverage retains its original scope and all four 95% floors: shared S98.31/B96.19/F100/L99.20, Worker S98.61/B95.92/F97.19/L99.70, UI S99.50/B97.20/F99.61/L99.88. Isolated L2 passed 33 real HTTP tests with 60/60 routes; isolated L3 passed all 20 browser journeys with no retries. L2 ran from a temporary source snapshot so its shared-path harness could not interrupt the daily dev server. All test stores and task servers were removed after validation. Live read-only preview requests through Caddy retrieved Kami and Cloudflare Open Graph titles, descriptions and external images. Local D1 import and repeated import both passed; Caddy verified 14 channels, 45 tags and 140 reports. The dev server remains online at `https://xray.dev.hexly.ai`. This revision is local only.

### Combined filters and reader alignment — 2026-09-22

Date-range, keyword and multi-tag filters now run before pagination and remain in reader URLs, history and page restoration. Tags appear only under the article title. The Reports and Related links cards use equal widths, aligned rounded headings and secondary count badges around the brightest reading surface. Channel settings keep the name and multiline description in a vertical form; adjacent submission code blocks stretch to equal height. Copy example uses a fixed token placeholder and explanatory text.

Validation: isolated L2 passed 34 real HTTP tests and 60/60 routes; isolated L3 passed all 22 browser journeys without retries. The new journeys cover unloaded matches, combined-filter pagination/history, source-tag unions, editing out of results, mobile focus and 320px filter/calendar containment. Desktop light/dark Caddy previews confirmed equal 345.6px side panels, identical top edges and heading heights, the brightest document surface, no page errors and no API mutations. Strict lint and production build passed; the existing Vite chunk-size warning remains. No database migration is introduced by this revision.

## Reading state

Articles persist `isRead` with the owning account in D1; existing and newly ingested
reports default to unread. Reading state is shared across devices on subsequent
loads or refreshes. A browser opening an article marks it read after loading the
content successfully. GET requests have no read-state side effects. Editing or
retrying ingestion preserves reading state.

Browser-only, origin-protected mutations:

| Method | Route | Scope |
| --- | --- | --- |
| PUT | `/api/channels/:id/articles/:articleId/read` | Mark one owned article read; idempotent |
| PUT | `/api/channels/:id/articles/read` | Mark all current articles in the owned channel read, across filters and pages |

Both routes derive the account from verified authentication, reject other tenants,
and are unavailable on the ingest host. New arrivals after a bulk update remain
unread. Channel responses expose `hasUnread`; article summaries and details expose
`isRead`. Unread articles and sidebar channels use a glowing dot without an unread
count. Refresh and mark-all-read actions sit above the channel list. Refresh keeps
the current filters and loaded page depth. The Demo inbox contains both read and
unread examples; ordinary restarts preserve reading progress, while an explicit
Demo reset replaces the catalog. See the [fixture matrix](13-environment-fixtures.md).

## Account-wide token administration

| Method | Browser route | Contract |
|---|---|---|
| GET | `/api/tokens` | `ManagedToken[]`; all active account-owned credentials with groups, scopes, `resourceScope`, and token tags; no hashes or secrets |
| POST | `/api/tokens` | Create with `{ label, group, scopes, resourceScope }`; returns `ManagedToken & { token: string }` (one-time plaintext secret) |
| PATCH | `/api/tokens/:id` | Update `{ label, group, scopes, resourceScope }` / `ManagedToken`; active owned token only |
| PUT | `/api/tokens/:id/tags` | `{ tagIds: number[] }` / `Tag[]` |
| DELETE | `/api/tokens/:id` | Revoke owned token (`{ revoked: true }`) |

Management requires browser Access authentication and same-origin mutation checks. The ingest hostname does not expose these routes, and Bearer keys (including Site Admin) grant no token administration rights. Labels are trimmed and validated at 1–64 characters. Lists exclude revoked tokens, while retained reports keep their source and tag associations.
