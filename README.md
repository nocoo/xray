<p align="center">
  <img src="assets/brand/icon-rounded.png" alt="Xray" width="128" height="128" />
</p>

<h1 align="center">Xray</h1>

<p align="center">按关注列表收集和阅读 X / Twitter 与自定义来源的内容。</p>

<p align="center">
  <a href="https://xray.hexly.ai">站点</a> ·
  <a href="docs/README.en.md">English</a>
</p>

## 这是什么

Xray 是一个内容监测与阅读工具。你可以把账号分成关注列表，通过 ingest API 写入外部生产者的内容，再在同一时间线中阅读、翻译和保存链接。

当前应用运行在 Cloudflare Workers 和 D1 上，浏览器入口通过 Cloudflare Access 登录。内容由外部生产者经独立的 ingest API 写入；Worker 本身不定时抓取任何数据源。

## 功能

- 创建关注列表，为成员添加标签和备注；按 `x.com`、`custom` 或全部来源查看分页时间线。
- 用 Groups 复用账号集合，从含用户名的 Twitter 导出文本批量导入，再复制到关注列表。
- 通过 Push token 读取关注列表成员并推送内容，按来源 ID 去重，记录接受、重复和拒绝的条目。
- 在仪表盘查看关注列表、成员、近期内容和采集记录，调整内容接收时间窗口。
- 在浏览器端通过本地 Magpie 网关（默认 `http://127.0.0.1:3425`、`group/fast`）使用 AI SDK agent 工具循环进行本地翻译并批量写回 D1；云端仅持久化翻译/摘要提示词（`Settings → Account & Prompts`）与翻译结果。
- 配置 zhe.to webhook，将时间线中的链接保存到指定文件夹。

## 使用

1. 打开[站点](https://xray.hexly.ai)，使用获准的账号通过 Cloudflare Access 登录。
2. 创建关注列表并添加成员，也可以先在 Groups 整理账号后复制进去。
3. 在 Tokens 页创建 Watchlist / Channel Push token 供外部生产者通过 API 写入；完整 token 只在创建时显示。Channel 也支持在频道设置中管理推送密钥。
4. 外部生产者可通过 `GET /api/v1/ingest/graph` 和 `POST /api/v1/ingest/push`（Watchlist）或 `POST /api/v1/ingest/articles`（Channel）写入数据；推送完成后，在对应页面阅读，并在 Settings（云端提示词 + Local Magpie）/ Integrations → zhe.to 配置翻译与保存。协议详情见[数据模型与接入](docs/03-data-model-and-ingest.md)。

## 开发

项目使用 Bun workspace，`packageManager` 指定 Bun 1.4.0。安装 Bun 后，从仓库根目录执行：

```bash
git clone https://github.com/nocoo/xray.git
cd xray
bun install --frozen-lockfile
bun run dev
```

`bun run dev` builds the shared package and starts the managed gateway. Open **https://xray.dev.hexly.ai** through Caddy for local preview and HMR. The gateway listens on 7007; native Worker and inspector ports are allocated dynamically.

| Command                                 | Purpose                                                   |
| --------------------------------------- | --------------------------------------------------------- |
| `bun run dev`                           | Resolve launcher mode, valid saved preference, then Demo  |
| `bun run dev -- --mode demo`            | Explicit persistent Demo session                          |
| `bun run dev -- --mode e2e`             | Fresh manual E2E session; switching remains available     |
| `bun run preview -- --mode demo`        | Build and serve the same UI from `packages/worker/static` |
| `bun run env:db -- init --mode demo`    | Initialize owned Demo storage and fixtures                |
| `bun run env:db -- migrate --mode demo` | Apply current migrations to Demo                          |
| `bun run env:db -- seed --mode demo`    | Seed only an unseeded Demo store                          |
| `bun run env:db -- reset --mode demo`   | Explicitly replace Demo data and discard its edits        |

Stop the active Demo session before database commands. Demo persists in `packages/worker/.cloudflare/environments/demo`; normal restarts retain edits. E2E uses a new owned `e2e-*` directory and cleans it up on shutdown. The retired `.wrangler/state-mock` store is preserved untouched.

The local header shows **Demo | E2E | Prod**. Accepted interactive choices persist as a mode enum; switching checks unsaved drafts and reloads the home page. API requests and reader caches remain bound to the accepted instance, so an old request cannot become a write to another backend. Only automated E2E disables both alternatives until shutdown. Manual E2E can switch back; leaving it cleans up its disposable data. Hosted deployments ignore local preferences; cloud CI also hides the control.

Demo/E2E retain real JWT verification with signed fixture identities, production migrations and normal CRUD. Known external services use native fixture bindings, and the launcher provisions local encryption keys; do not configure daily `.dev.vars` for these sessions. Channel Markdown and related-preview images remain external HTTPS links. See the [environment contract](docs/12-local-environments.md) and [fixture matrix](docs/13-environment-fixtures.md).

Local Prod connects to the deployed API with the real Access identity. Its edits, deletions, translations and integrations can affect production data. Install `cloudflared`, sign in, then explicitly select Prod:

```bash
bun run login:prod
bun run dev -- --mode prod
```

Credentials stay on the local server. Automated tests never select the real Prod service. Both Vite and locally served built assets support the same environment contract; only a trusted launcher injects the bootstrap marker, including automated CI with a hidden control.

```bash
bun run build       # shared、UI 和 Worker 的部署预检构建
bun run typecheck
bun run lint
```

自建部署需要自己的 D1、浏览器与 ingest 域名、Access 配置和服务端密钥；先调整 [cloudflare.config.ts](packages/worker/cloudflare.config.ts)，再按架构文档部署。仓库配置包含维护者的生产资源信息。

```text
packages/ui/        React 页面、组件和 viewmodel
packages/worker/    Hono API、D1 仓储与迁移
packages/shared/    内容协议、DTO 与共享类型
scripts/           环境、门禁校验与发布工具
e2e/               浏览器端到端测试
```

## 测试

安装依赖并运行 `bun run build:shared` 后，从仓库根目录执行：

| 测试层                                    | 命令              |
| ----------------------------------------- | ----------------- |
| 共享逻辑、UI 与 Worker 单元测试           | `bun run test`    |
| Worker HTTP integration + route inventory | `bun run test:l2` |
| 浏览器端到端测试                          | `bun run test:l3` |

L2 and L3 own their fresh native E2E resources and reject inherited production credentials. Use `bun run test:l2` for HTTP tests plus the endpoint inventory gate. Install Chromium with `bun x --no-install playwright install chromium`; `bun run test:l3` builds the application, starts its own gateway and Worker, supplies signed identities and addresses, and cleans up afterward. Direct unmanaged Playwright invocation is rejected. Do not point tests at daily Demo or Prod.

On 2026-09-27, the full native L2 suite passed 41 tests across six files with cleanup, including concurrency and ownership regressions. The final managed L3 suite passed 25/25 in 2.4 minutes with cleanup. Google Chrome acceptance through the local Caddy address passed persistence, draft guards, switching and the manual E2E lifecycle; six captured product surfaces were reviewed. CI execution, real Prod verification and a complete visual audit remain unverified. See [6DQ](docs/06-testing-6dq.md), [AGENTS.md](AGENTS.md) and the [current verification record](docs/12-local-environments.md).

## 技术栈

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-20232A?logo=react&logoColor=61DAFB)
![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white)
![Hono](https://img.shields.io/badge/Hono-E36002?logo=hono&logoColor=white)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare_Workers-F38020?logo=cloudflareworkers&logoColor=white)
![D1](https://img.shields.io/badge/D1-F38020?logo=cloudflare&logoColor=white)

| 部分       | 实现                                                 |
| ---------- | ---------------------------------------------------- |
| Web 界面   | React、Vite、React Router、Tailwind CSS、Recharts    |
| API 与数据 | Hono、Cloudflare Workers、D1；Cloudflare Access 登录 |
| 写入与查询 | 独立 Ingest / Query HTTP API（Bearer token 鉴权）    |
| 开发与测试 | Bun workspace、Turborepo、Biome、Vitest、Playwright  |

## 文档

- [文档索引](docs/README.md)
- [架构与环境配置](docs/02-architecture.md)
- [数据模型与推送协议](docs/03-data-model-and-ingest.md)
- [功能说明](docs/04-features.md)
- [Channels 说明](docs/11-channels.md)
- [Query tokens](docs/16-query-tokens.md)
- [Local Magpie translation](docs/17-local-magpie-translation.md)
- [Local environments](docs/12-local-environments.md)
- [Environment fixtures](docs/13-environment-fixtures.md)
- [变更记录](CHANGELOG.md)

## 许可证

仓库尚未提供 LICENSE 文件。
