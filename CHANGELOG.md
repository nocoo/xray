# Changelog

All notable changes to X-Ray are documented in this file.

## v2.9.5

### Changed

- Upgrade @nocoo/basalt to ^3.10.5 and clean up 6-zone & mobile safari layout (#729)

## v2.9.4

### Fixed

- Prevent mobile horizontal overflow and clipping

## v2.9.3

### Added

- Add channel get api and drop staging hosts

### Changed

- Sync token, admin, and host contracts

## v2.9.2

### Fixed

- Prevent button label wrapping in flex rows

## v2.9.1

### Added

- Unify api tokens with orthogonal scopes

### Fixed

- Polish token editor and publishing labels
- Address token review findings

## v2.9.0

### Fixed

- Render x articles as markdown in reader

## v2.8.29

### Added

- Unify watchlist and channel fullscreen reader

### Changed

- Bump ws override to 8.23.4
- Add x article showcase to demo fixtures
- Enrich demo fixtures with long reader posts
- Bump zod from 4.6.6 to 4.6.7
- Bump remark-cjk-friendly from 2.3.5 to 2.3.6
- Bump @vitejs/plugin-react from 6.0.2 to 6.4.0
- Bump cf from 1.2.0 to 1.4.0
- Bump vite from 8.4.4 to 8.4.6
- Bump @cloudflare/vite-plugin from 2.2.0 to 2.2.3
- Bump miniflare from 5.20261216.0 to 5.20261217.1

### Fixed

- Isolate reader widget styles from prose rules
- Dedupe t.co links and resolve rich link cards
- Keep translation batches in feed order

## v2.8.28

### Added

- Polish watchlist sheet and card motion
- Wire local magpie translation into ui
- Add ai sdk magpie translation engine
- Add passive prompts and batch translation

### Changed

- Normalize registry urls in bun.lock
- Unify vm translation patches and guard races
- Inline coordinator leases and trim translator api
- Harden flusher content version and registry gc
- Pack flusher batches in linear byte time
- Align input groups, stats row, and masonry list
- Share token dialogs, sidebar hook, and channel panes
- Unify post dialogs, previews, and media tiles
- Share entity fields, icon badges, and confirm dialogs
- Simplify media proxy, previews, and parsers
- Trim translation, user, and secret repos
- Batch ingest push writes and return updated item
- Inline member tags and simplify token updates
- Batch entity updates and unify group copy
- Combine settings reads and batch readback
- Share worker route bodies and json helpers
- Unify zero-dep shared validation helpers
- Lazy load route views to split ui bundle
- Memoize watchlist rows and isolate clock ticks
- Dedupe channel pages and reuse tags context
- Query ingest graph with single left join
- Batch dashboard queries into one d1 call
- Prune dead deps, exports, and wrappers
- Sync agents contracts and cf version
- Add local magpie translation plan

### Fixed

- Write wal tombstones when stale removal fails
- Persist superseded wal ids for root recovery
- Preserve independent wal roots across tabs
- Preserve full wal chains during recovery
- Unify stale wal cleanup and chain recovery
- Keep server snapshots monotonic and quote deps
- Enforce flusher single-flight and wal safety
- Map member fk errors to 404 instead of 409
- Guard stale acks, route errors, and unmount
- Harden flusher conflicts, keepalive, and leases
- Make member tags and secret updates atomic
- Tighten unknown-key checks, author fallback, and proxy cleanup
- Align merged quote_only mutationId with vm
- Stop delayed scroll resets on top-zero articles
- Omit false required prop on entity name field
- Remove duplicate sidebar toggle and align css
- Map invalid tags to 400 in member patch
- Unify feedback notices with basalt toast
- Clarify magpie browser gateway key error

### Removed

- Remove legacy cloud ai and translation

## v2.8.27

### Added

- Add see more expand and article dialog
- Resolve referenced quotes replies retweets
- Enrich post previews and fix dock flicker

### Changed

- Expand text clamp on post cards

## v2.8.26

### Fixed

- Resolve and cache x member avatars

## v2.8.25

### Added

- Redesign watchlist members view
- Complete watchlist, group, member crud

## v2.8.24

### Fixed

- Proxy x avatars and restore blue verified

## v2.8.23

### Added

- Full crud and editable scopes for tokens
- Align x cards, motion, delete, fallback

### Changed

- Align card header and empty hierarchy
- Strip basalt overrides in card views

### Fixed

- Auto-reclaim stale active.lock

## v2.8.22

### Changed

- Align /api/live with system1-live

## v2.8.21

### Added

- Redesign card overflow dropdown menu
- Redesign compact x cards and reader

## v2.8.20

### Changed

- Align page header actions across views
- Unify watchlist toolbar and tab gap

## v2.8.19

### Added

- Adopt basalt 3.10 surface segment control in member dialog

### Changed

- Align toolbar icon buttons with basalt 3.10
- Bump @nocoo/basalt to ^3.10.0

## v2.8.18

### Changed

- Align dashboard StatCard role assertion with basalt 3.9
- Migrate bare HTML controls to basalt primitives
- Normalize basalt spacing, padding, radii, and semantic ink
- Revert basalt card anti-clipping hacks and strip CSS overrides
- Bump @nocoo/basalt to ^3.9.0
- Bump @nocoo/basalt to ^3.8.0
- Tighten gitleaks and gitignore
- Bump hono/es-toolkit for G2 OSV advisories
- Update audited base-ci pin to v2026.29
- Bump base-ci to v2026.29
- Bump cf 1.0.0 to 1.2.0
- Bump @cloudflare/vite-plugin
- Bump miniflare 5.20261216.0
- Bump @cloudflare/workers-types
- Bump vite 8.4.2 to 8.4.4
- Bump @playwright/test 1.66.1
- Bump react-router 8.5.5
- Bump @types/react 19.3.4
- Bump remark-cjk-friendly 2.3.5

## v2.8.17

### Changed

- Upgrade `@nocoo/basalt` to `3.7.0` and adopt structured `SidebarItem` controls
- Cover channel stats and slim exists checks in D1

## v2.8.16

### Changed

- Migrate to bun 1.5 native tooling

## v2.8.15

### Changed

- Bump base-ci workflows to v2026.27

## v2.8.14

### Changed

- Adopt basalt login-badge component

## v2.8.13

### Added

- Align header filters and add time range

## v2.8.12

### Fixed

- Fix workerd x-video fetch and lightbox

## v2.8.11

### Added

- Add x video preview and lightbox

### Changed

- Align bun runtime to 1.4.0

### Removed

- Remove unused osv waiver

## v2.8.10

### Changed

- Override semver to ^7.8.6
- Unify views, vms and basalt 3.6
- Unify http, repos, runtime and tests
- Slim boundaries, producer and scripts
- Migrate unit suites to sqlite d1
- Bump vite from 8.2.4 to 8.4.2
- Bump esbuild from 0.28.1 to 0.28.2
- Bump turbo from 2.11.13 to 2.11.14
- Bump jose from 6.2.19 to 6.3.1
- Migrate from wrangler to cf cli 1.0
- Bump base-ci to v2026.26
- Normalize agents.md and repo skills to v3
- Bump wrangler 4.156.0 -> 4.171.0
- Bump tailwind-merge 3.7.2 -> 3.7.3
- Bump @playwright/test 1.65.1 -> 1.65.2
- Bump @biomejs/biome 2.6.9 -> 2.6.10
- Override ws to ^8.23.0 for GHSA-37g9-w4hg-h9qr (#692)
- Bump tailwind-merge from 3.7.1 to 3.7.2 (#691)
- Bump jose from 6.2.18 to 6.2.19 (#689)
- Bump recharts from 3.11.0 to 3.11.3 (#685)
- Bump @cloudflare/workers-types from 5.20261024.1 to 5.20261129.1 (#642)
- Upgrade @nocoo/basalt to 3.6.3
- Bump @vitest/coverage-v8 from 5.1.1 to 5.1.2 (#686)
- Bump vitest from 5.1.1 to 5.1.2 (#687)
- Bump react-router from 8.5.2 to 8.5.3 (#684)
- Bump hono from 4.13.19 to 4.13.23 (#683)
- Bump @types/react from 19.3.0 to 19.3.3 (#682)
- Bump @biomejs/biome from 2.6.8 to 2.6.9 (#681)
- Bump tailwind-merge from 3.7.0 to 3.7.1 (#676)
- Bump jose from 6.2.13 to 6.2.18 (#649)
- Enable PR concurrency cancellation and upgrade base-ci to v2026.25
- Migrate to unified pipeline.yml (base-ci v2026.24)
- Enable fullyParallel with 3 workers to balance L4 shards
- Shard L4 E2E with 2 workers and decouple L3 from B1
- Upgrade base-ci to v2026.20
- Migrate release workflow to base-ci v2026.19 and production env
- Reuse B1 build artifact in L3/L4, adopt setup-playwright, and pin base-ci v2026.18
- Enable B1 build, deduplicate L1 tests, set 80% floor
- Align workflows to base-ci v2026.17
- Run workspace coverage gates concurrently in check-coverage
- Upgrade @nocoo/basalt to 3.6.0
- Exclude comments in base-ci mentions and extract quality check name
- Derive release check name from workflows
- Harden base-ci pin contract checks
- Bump vitest to 5.1.1
- Bump react-router to 8.5.2
- Bump @vitest/coverage-v8 to 5.1.1
- Bump recharts to 3.11.0
- Bump @playwright/test to 1.65.1
- Bump turbo to 2.11.13
- Bump hono to 4.13.19
- Bump @biomejs/biome to 2.6.8
- Normalize AGENTS.md to system1 v2 standard

### Fixed

- Restore gitleaks config
- Polish card scroll clip and group picker
- Restore missing browser url import
- Extract xray-build artifact into packages/ directory
- Fail closed when gitleaks is missing in pre-commit
- Keep channel reading surface on basalt-bright after 3.6.0 upgrade
- Upgrade base-ci pin to v2026.16
- Ensure reliable subprocess timeout in Linux Bun runtime
- Fail closed on unverified CI in tag recovery command
- Prevent follow-tags and signal-terminated scanner bypasses
- Harden release tag creation against review findings
- Gate release tags on successful CI

### Removed

- Remove retired twitter-cli producer
- Fix p0 ui bugs and remove dead code
- Remove subtitles on content pages
- Remove coverage-padding and view render tests, enforce 90/85 thresholds
- Remove legacy/v1, exclude ui/dev, and enforce 4-metric L1 guards
- Drop webkit and trim redundant L4 E2E specs

## v2.8.9

### Fixed

- Use candy colors in dashboard charts
- Distinguish author and agent in article byline

## v2.8.8

### Added

- Show dashboard channel breakdown
- Add channel article author icon

## v2.8.7

### Added

- Show relative timestamps in tables
- Show article receipt timestamps

### Changed

- Trim redundant interface copy
- Unify inline management actions
- Unify article timestamp styling
- Show only the translate icon
- Compact watchlist card footers

### Fixed

- Format generated changelog headings

## v2.8.6

### Added

- Run L1 pre-commit on git index snapshot

### Changed

- Bump @nocoo/basalt to 3.5.1
- Migrate to basalt 3.5
- Upgrade @nocoo/basalt from 3.2.1 to 3.3.6
- Migrate to System1 v1.3.0 native mode (base-ci v2026.15)
- Pin deploy-worker to base-ci v2026.12
- Migrate to base-ci v2026.12 quality.yml with strict slot-status
- Pin base-ci to v2026.10
- Assert basalt SidebarFooter default padding
- Release v2.8.5
- Bump entities 8.1.0 → 9.0.0
- Expect basalt default header action icon size
- Bump @playwright/test 1.64.1 → 1.65.0
- Bump @biomejs/biome 2.6.4 → 2.6.6
- Bump remark-cjk-friendly 2.3.3 → 2.3.4
- Bump vitest and @vitest/coverage-v8 5.0.5 → 5.1.0
- Bump tailwindcss and @tailwindcss/vite 4.3.3 → 4.3.5
- Bump lucide-react 1.61.0 → 1.70.0
- Bump hono 4.13.13 → 4.13.17
- Use basalt SidebarFooter and SidebarUser defaults
- Use basalt defaults for AppHeader actions
- Align sidebar header with basalt catalog defaults
- Release v2.8.4
- Bump @biomejs/biome 2.6.3 → 2.6.4
- Bump react-router 8.5.0 → 8.5.1
- Bump wrangler 4.152.0 → 4.156.0
- Release v2.8.3
- Override undici to 7.30.1
- Bump wrangler to 4.152.0
- Bump remark-cjk-friendly to 2.3.3
- Bump lucide-react to 1.61.0
- Bump @cloudflare/workers-types to 5.20261024.1
- Bump @biomejs/biome to 2.6.3
- Bump happy-dom to 21.0.4
- Repin base-ci for node 26.12.1
- Bump @nocoo/basalt to 3.2.1
- Release v2.8.2
- Override vite to 8.2.4 for security fixes
- Bump jose to 6.2.13
- Bump @nocoo/basalt to 3.2.0
- Bump react-router to 8.5.0
- Bump react and react-dom to 19.3.1
- Bump vitest and @vitest/coverage-v8 to 5.0.5
- Bump @playwright/test to 1.64.1
- Bump wrangler to 4.151.3
- Bump turbo to 2.11.10
- Bump lucide-react to 1.60.0
- Bump @cloudflare/workers-types to 5.20261019.1

## v2.8.1

### Fixed

- Query one authorized source per request

## v2.8.0

### Added

- Add scoped read-only query tokens
- Refine token table layout and hierarchy

## v2.7.0

### Added

- Polish ui with basalt 3.1 and lucide
- Add account-wide token management

### Changed

- Upgrade base-ci to v2026.9
- Bump vitest and @vitest/coverage-v8 to 5.0.4
- Bump wrangler to 4.149.0
- Bump turbo to 2.11.7
- Bump source-map-js override to 1.2.2
- Bump sharp override to 0.35.5
- Bump remark-cjk-friendly to 2.3.2
- Bump lucide-react to 1.55.0
- Bump hono to 4.13.13
- Bump @playwright/test to 1.64.0
- Bump @cloudflare/workers-types to 5.20261012.1

### Fixed

- Align shell and page spacing with basalt
- Preserve pagination when marking reports read

## v2.6.0

### Changed

- Record corrected production delivery
- Record corrective release verification

### Fixed

- Contain touch-sized environment segments
- Unify mobile reader action popovers
- Restore reading position after content edits
- Preserve scroll on read acknowledgement

## v2.5.7

### Added

- Integrate immersive mobile reader
- Support document reading positions
- Disclose mobile reader actions

### Changed

- Record published reader acceptance
- Define immersive mobile reading contract

### Fixed

- Preserve build validation controls
- Keep local validation offline

## v2.5.6

### Added

- Add article copy feedback and unified dashboard content statistics.
- Unify local Demo, E2E and Prod application environments with isolated fixture state and authenticated gateways.

### Changed

- Upgrade entities to 8.1.0, Vitest and coverage-v8 to 5.0.3, Biome to 2.5.15, and Turbo to 2.11.5.

### Fixed

- Preserve selected-article focus during loading and lock environment switching only for automated E2E sessions.
- Keep undici on the patched 7.29.1 release and cover interrupted HTML entities in native Worker previews.
- Pin channel-filter browser clocks to fixture time so date tests survive month boundaries.

## v2.5.5

### Changed

- Bump wrangler to 4.136.3 (#595)
- Bump turbo to 2.11.3 (#594)
- Bump workers types (#592)

### Fixed

- Render cjk markdown emphasis correctly

## v2.5.4

### Added

- Persist channel article reading state
- Add channel article refresh button

### Changed

- Merge g1 into unified l1

### Fixed

- Align green unread indicators
- Restore compact mobile channel reading

## v2.5.3

### Added

- Add content loading skeletons

## v2.5.2

### Fixed

- Keep related links beside the reader

## v2.5.1

### Fixed

- Show reader links and centered empty states

## v2.5.0

### Added

- Refine channel reader and settings
- Expand mock watchlists and groups
- Expand mock channel and tag scenarios
- Add article source preview panels
- Redesign the tag management catalog
- Refine channel tags and content surfaces

## v2.4.1

### Added

- Add article editing and channel tags

### Fixed

- Synchronize workspace versions in the release lockfile

## v2.4.0

### Added

- Centralize channel management
- Add channels markdown reader
- Add channel article ingestion api
- Switch local mock and product data
- Add Hexly project link and header tooltips

### Changed

- Record channel management verification
- Record channels delivery and verification
- Align ingest hostname with worker domain
- Define channels implementation contract
- Open activity panel before checking logs
- Use caddy for local preview
- Enforce four-metric coverage floor
- Update wrangler
- Update turbo
- Update workers-types
- Update lucide-react
- Standardize claude handbook
- Update @nocoo/basalt to 2.1.8
- Align Wrangler release runtime
- Update biome
- Update react-router
- Update hono
- Align vitest 5.0.1
- Sync locked wrangler version
- Upgrade wrangler to 4.131.2
- Upgrade turbo to 2.10.13
- Upgrade lucide react to 1.46.0
- Upgrade workers types to 5.20260914.1
- Upgrade happy dom to 20.14.5
- Upgrade wrangler to 4.131.1
- Upgrade lucide react to 1.45.0
- Upgrade workers types to 5.20260911.1
- Upgrade biome to 2.5.13
- Upgrade tailwind-merge to 3.7.0
- Upgrade react-dom types
- Upgrade react-dom to 19.3.0
- Upgrade happy-dom to 20.14.3
- Upgrade @types/react to 19.3.0
- Pin base-ci to ad43150
- Pin base-ci to verified sha
- Migrate workflows to base-ci

### Fixed

- Refine channel surfaces and reader controls
- Disable worker default and preview urls
- Complete shared header content
- Collect workspace coverage reports
- Add release proof permissions

### Removed

- Drop unused ci secrets inherit

## v2.3.5

### Changed

- Upgrade basalt to 2.1.7

### Fixed

- Add no-store cache-control header to live route

## v2.3.4

### Fixed

- Drop unavatar avatar fallback
- Restore video poster frame capture

## v2.3.3

### Added

- Translate quoted and reply card text

### Fixed

- Stop hover jitter on media buttons

## v2.3.2

### Added

- Merge settings pages into one

### Fixed

- Use full-width cards on settings

## v2.3.1

### Fixed

- Hide source filter legend and align

## v2.3.0

### Added

- Play feed videos in popup
- Add lightbox gallery with 80% stage
- Prefix html title with page name
- Use basalt dock for timeline
- Switch accent to deep rose
- Add snappy card enter motion
- Migrate pages and controls to basalt
- Migrate app chrome to basalt
- Adopt xray family identity

### Changed

- Override sharp to 0.35.4
- Add local debug feed seeder
- Add @nocoo/basalt 2.1.2
- Refresh bilingual project readmes
- Upgrade wrangler to 4.129.1
- Bump lucide-react to 1.42.0
- Upgrade workers types
- Bump workers types to 5.20260906.1
- Bump jose 6.2.11 → 6.2.12
- Upgrade workers types to 5.20260905.1
- Resolve jose dependency update with main
- Upgrade lucide-react to 1.41.0 (#494)
- Bump jose 6.2.10 → 6.2.11
- Upgrade hono to 4.13.7
- Upgrade playwright to 1.63.0
- Bump workers types to 5.20260904.1
- Upgrade wrangler to 4.129.0
- Upgrade vitest to 5.0.0
- Upgrade workers types to 5.20260903.1
- Upgrade lucide-react to 1.40.0
- Upgrade happy-dom to 20.14.0
- Upgrade react-dom types to 19.2.7
- Upgrade biome to 2.5.12
- Upgrade turbo to 2.10.12
- Upgrade biome to 2.5.11
- Upgrade hono to 4.13.5
- Upgrade wrangler to 4.127.1
- Upgrade workers types to 5.20260831.1
- Upgrade testing-library to 16.3.3
- Upgrade react-router to 8.3.1
- Upgrade happy-dom to 20.12.0
- Upgrade lucide-react to 1.38.0
- Hono 4.13.3 → 4.13.4

### Fixed

- Put short source filter beside page actions
- Polish lightbox media preview
- Drop lightbox panel, keep overlay blur
- Put loading button icons in icon prop
- Restore image preview opener focus
- Skip proxy for non-twitter media
- Use dialog for image lightbox
- Use basalt button for card actions
- Snapshot translate status in one query
- Restore dock focus in commit phase
- Return pending for in-flight translate
- Translate claimed items newest first
- Limit dock percent width to overlay
- Restore dock focus from page parent
- Cap overlay dock to container width
- Claim translate batches atomically
- Align tweet metric and action rows
- Retry pending items on auto-translate
- Scope e2e headings to content island
- Keep sidebar nav as real links
- Restore mobile nav focus and lock
- Close group delete dialog on error
- Overlay dock and wire tab panels
- Size feed columns from container
- Restore dashboard chart height and colors
- Refine feed card chip and quotes
- Split dock from content island
- Auto-translate watchlist on enter
- Unify feed card chrome
- Replace leftover native controls

### Removed

- Remove unused watchlist post card
- Drop unused local ui kit

## v2.2.2

### Added

- Add expandable post text clamp

### Changed

- Upgrade lucide-react 1.33.0 → 1.34.0 (#443)

## v2.2.1

### Fixed

- Rebalance masonry after media settles
- Restore continuous masonry for posts

### Changed

- Bump lucide-react 1.33.0 → 1.34.0

## v2.2.0

### Added

- Add dashboard ingest and item trends
- Add recharts for dashboard charts
- Add worker release cd workflow

### Changed

- Restyle dashboard with charts and table

## v2.1.9

### Changed

- Bind columns pages to production path
- Cover css columns page stability
- Use css columns for posts feed
- Pin local worker to port 37007
- Bump workers-types to 5.20260823.1
- Bump jose 6.2.9 → 6.2.10 (#435)
- Bump @biomejs/biome 2.5.9 → 2.5.10
- Bump workers-types to 5.20260822.1
- Bump workers-types to 5.20260821.1
- Bump wrangler 4.124.0 → 4.125.0
- Bump workers-types to 5.20260820.1
- Bump happy-dom 20.11.2 to 20.11.6
- Bump lucide-react 1.32.0 to 1.33.0
- Bump coverage-v8 to 4.1.11 (#421)
- Bump vitest 4.1.10 to 4.1.11 (#420)
- Bump hono 4.13.2 to 4.13.3 (#419)
- Bump workers-types to 5.20260819.1 (#418)
- Bump lucide-react 1.30.0 → 1.32.0 (#416)
- Bump wrangler 4.123.0 → 4.124.0 (#415)
- Bump turbo 2.10.10 → 2.10.11
- Bump @biomejs/biome 2.5.8 → 2.5.9
- Bump @cloudflare/workers-types 5.20260817.1 → 5.20260818.1
- Bump jose 6.2.8 → 6.2.9
- Bump turbo 2.10.9 → 2.10.10
- Bump @cloudflare/workers-types to 5.20260817.1

### Fixed

- Isolate css column pages on loadmore

## v2.1.8

### Fixed

- Query author profile on lizheng.blog

## v2.1.7

### Added

- Fill me profile from firefly

### Changed

- Mark s6 ingest graph done

## v2.1.6

### Added

- Live-fetch watchlist graph at start
- Add ingest graph bearer route
- Accept empty ingest members graph

### Changed

- Expand ingest graph l2 matrix
- Prove live graph before mode branches
- Send host header in graph l2
- Require live graph on every start
- Sync token model across index
- Plan ingest graph implementation
- Require l2 for ingest graph
- Producer fetches graph via token
- Add ingest graph api surface
- Specify ingest token read-write
- Lock token as ingest agent auth
- Document v2 local env fields
- Bump hono to 4.13.2
- Bump wrangler to 4.123.0
- Bump @cloudflare/workers-types to 5.20260814.1
- Bump @cloudflare/workers-types to 5.20260813.1
- Bump wrangler to 4.122.0
- Tighten refresh skill from second dry-run

### Fixed

- Keep live graph if members file missing
- Let --env override ingest base env
- Enforce nanoid ^3.3.18 for GHSA-2v37-7h3g-55p8
- Bump nanoid override to ^3.3.18

## v2.1.5

### Added

- Show quote embeds and rt attribution

### Changed

- Clarify refresh skill from agent dry-run
- Point claude.md at refresh skill
- Add xray-refresh-watchlists agent skill

## v2.1.4

### Added

- Infinite scroll feed flush to bottom
- Watchlist side panels and card scroll-snap
- Add right-edge slide panel primitive

### Fixed

- Give x source chip more logo padding
- Use official x blue verified badge svg
- Unify settings and activity panel width
- Show x source chip as logo only
- Dynamic focus trap and decouple logs load
- Harden logs state snap and translate race
- Hide decorative x logo from screen readers
- Unmount closed slide panel for a11y
- X-style quote context and nested embed
- Brand x.com chip with x mark and colors

## v2.1.3

### Fixed

- Restore worker static gitkeep for l2
- Lengthen l2 wrangler startup and log

## v2.1.2

### Added

- Restore media proxy for images and video
- 60m spread schedule for watchlist refresh
- Structured debug logs for refresh failures
- Real-http l2 harness and route gate
- Extract page viewmodels for mvvm

### Changed

- Flock lock and 429 retry wording
- Align refresh lock, 429, capacity contracts
- Note last-success written after push
- Point agents at ~/.config/xray/push.env
- Document global push token path
- Harden l3 tokens settings flow
- Lock l1 denom and 95% branch floors
- Lift worker l1 to 95% three metrics
- Raise ui vm and api coverage
- Raise shared package branch coverage
- Enforce l1 95/95/95 coverage gate
- Assert zheto dual-tenant isolation
- Tighten dual-tenant item and token checks
- Complete dual-actor l2 isolation matrix
- Expand l3 flows and align husky 6dq
- Raise l1 coverage gate to 95%

### Fixed

- Reject zhe.to nondefault port; fresh clock
- Parse zhe.to urls before path allowlist
- Harden media proxy redirects and mime
- Accept zhe.to link/create webhook urls
- Capture video poster frame like x.com
- Live relative time from post vs now
- Map tweet media and prefer post created_at
- Keep flock inode; bound lock handshake
- Hold epoch lock with python flock
- Content-verified lock takeover and age bound
- Return 0 pause when epoch already ended
- Rename-based lock takeover; epoch start slack
- Safe stale lock unlink; recheck epoch after wait
- Exclusive-create epoch lock (wx)
- Atomic epoch lock and hard epoch cutoff
- Epoch lock and cache-only watermarks
- Watermark after push; noop empty incremental
- Min-gap on actual starts; live-only watermark
- Return dropped handles from schedule rebase
- Report rebase drops and late window drops
- Address codex p1/p2 refresh schedule issues
- Restore default jwt verifier for tests
- Dual-actor l2 isolation and l3 docs
- Address codex p1 coverage ci l2 isolation
- Skip l3 when worker unreachable
- Translate cards without full page reload
- Ai settings test ui and kek errors

### Removed

- Remove unused worker static keepfile

## v2.1.1

### Added

- Wire card translate to real api
- Add worker ai client for translate

## v2.1.0

### Added

- Member edit dialog with tags
- Custom zheto save and member tags
- Ai test connection and summary fill
- Ingest logs list and dashboard recent
- Group bulk import and copy to watchlist
- Twitter export member import parse
- Add refresh:watchlists producer script
- Map twitter-cli json to canonical
- Polished create dialogs for new entities
- Dynamic watchlist group sidebar items

### Changed

- Add release script for monorepo
- Product gap routes and docs honesty
- P5 mentions member edit tags
- Note member edit tags path
- Summary batch persist and member retag
- Note product-gap route harness coverage
- Route harness for product gap apis
- Mark product gaps p1-p5 done
- Isolate twitter-cli behind timeline source
- Inject push batch orchestration
- Inject spawn for producer orchestration
- Ignore twitter-cli producer cache
- Bump wrangler to 4.120.1
- Bump @cloudflare/workers-types to 5.20260811.1
- Bump @playwright/test from 1.55.1 to 1.62.1
- Sync readme s4-s5 status
- Bind xray.hexly.ai as worker custom domain

### Fixed

- Copy chunk 14 rows for d1 binds
- Bulk batch and ai host validation
- Draft ai test and tag load errors
- Reject over-limit import seeds
- Multi-row group bulk and copy select
- Shared ai endpoint validator bounds
- Zheto save uses shared api client
- Harden ai test connection bounds
- Fail translate when summary fails
- Integer-only ingest log limit
- Batch group import/copy and empty ids
- Scrapeable-only twitter export parse
- Clearer twitter-cli missing/login errors
- Import pushIngestBatch in refresh script
- Whitelist twitter child env
- Producer r2 scrub env and strict cli
- Address producer review p1-p3
- Harden producer map and url utils
- Run gitleaks CLI instead of action artifact path
- Horizontal compact member cards
- Caddy host hmr and origin allowlist
- Compact uniform member cards
- B05 l3 controls, me footer, live health
- Trust access jwt without email allowlist

### Removed

- Drop useless catch in bunSpawn
