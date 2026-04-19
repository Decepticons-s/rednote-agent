# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Snapshot

Rednote Growth Agent is now an implemented pnpm monorepo (not docs-only anymore):
- `apps/web`: React + Vite operations UI
- `apps/server`: Node HTTP API that orchestrates research/topic/draft flow
- `packages/*`: domain modules (`agent-core`, `content-engine`, `platform-adapters`, `browser-runtime`, `policy`, `storage`, `shared`)

Current implemented product path is Xiaohongshu Phase 0: research -> topic generation -> draft generation + QA.
**Multi-account support**: accounts organize into "business lines" (AccountGroup). Each group shares research/topics/brand settings; each account has its own persona/tone and private draft box.
Publisher automation methods exist as interfaces/stubs, but final publish automation is intentionally not implemented yet.

## Prerequisites

- Node.js >= 20
- pnpm >= 10
- `bb-browser` available (global or repo-local)
- Chrome login session for Xiaohongshu
- `.env` configured from `.env.example`

## Common Commands

### Install

```bash
pnpm install
```

### Run (recommended: one command)

```bash
./start.sh
```

This script starts Chrome remote debugging, `bb-browser daemon`, API server, and web UI.

### Run (manual split)

```bash
pnpm run dev
```

Or separately:

```bash
pnpm run dev:server
pnpm run dev:web
```

### Build / Typecheck / Clean

```bash
pnpm build
pnpm typecheck
pnpm clean
```

### Lint

Only web app has lint script currently:

```bash
pnpm --filter web lint
```

### Package-scoped development

```bash
pnpm --filter @rednote/content-engine build
pnpm --filter @rednote/storage typecheck
```

### Tests / validation

There is currently no Vitest/Jest test suite configured.
Use script-level validation for browser/runtime flow:

```bash
pnpm exec tsx scripts/test-browser.ts
pnpm exec tsx scripts/test-navigate.ts
```

For a "single test" equivalent, run one script directly (for example `test-browser.ts`).

## Runtime Configuration

Key env vars (see `.env.example`):
- `LLM_API_BASE`, `LLM_MODEL`, `LLM_THINKING`, `LLM_API_KEY`
- `CDP_HOST`, `CDP_PORT` (legacy/runtime helpers)
- `DATA_DIR` (SQLite path root; default `./data`)

`apps/server` resolves `bb-browser` binary in this order:
1. `BB_BROWSER_BIN`
2. `.global-npm/bin/bb-browser`
3. `node_modules/.bin/bb-browser`
4. `bb-browser` from PATH

## High-level Architecture

### End-to-end flow

1. Web UI sends requests to `/api/*` (Vite proxy -> `127.0.0.1:3001`)
2. API layer in `apps/server/src/index.ts` coordinates adapters and engines
3. `platform-adapters` fetches Xiaohongshu data through `bb-browser site` commands
4. `content-engine` calls OpenAI-compatible LLM endpoint for summarize/topics/drafts
5. `policy` runs QA checks and risk classification
6. `storage` persists workspace data, sources, drafts, audit logs in SQLite

### Important implementation detail

`packages/agent-core/src/orchestrator.ts` contains a richer orchestrator abstraction, but current API server directly wires modules itself instead of delegating to `AgentOrchestrator`. Keep this in mind before refactoring flow ownership.

### Module boundaries (enforced by design)

- `agent-core`: orchestration only
- `content-engine`: generation only
- `platform-adapters`: platform I/O only
- `browser-runtime`: `bb-browser`/browser command wrapper only
- `policy`: QA/risk checks only
- `storage`: persistence + audit only
- `shared`: cross-package types/utilities/errors

Do not move DOM/platform specifics into content or orchestration layers.

## Data and State

- Persistent data: SQLite at `data/rednote.db` via `StorageService`
- **Multi-account session**: server keeps `groupSessions` Map (per group: sources, topics, brand, product) and `accountDrafts` Map (per account: drafts)
- v4 migration: `account_groups`, `accounts`, `account_sessions` tables; existing data auto-migrates to default group/account
- Core types and status models are defined in `packages/shared/src/types.ts` (includes `AccountGroup`, `Account`, `AccountSessionData`, `LoginStatusType`)
- Draft status lifecycle: `draft` → `published` → `archived` (manual toggle)
- Research sources support `bookmarked` flag (persisted in SQLite)
- Frontend store persists `searchHistory` (batch metadata + sources) to localStorage
- Frontend `activeSourceIds` tracks which batch's sources to use for topic generation
- **Data isolation**: brand/product/research/topics belong to AccountGroup (shared within group), drafts belong to Account (isolated per account)

## API Surface (current)

Defined in `apps/server/src/index.ts`:

### Multi-account management
- `GET /api/groups` — all groups + accounts
- `POST /api/groups` — create group
- `PUT /api/groups/:id` — update group
- `DELETE /api/groups/:id` — delete group (must be empty)
- `GET /api/accounts` — all accounts (with login status)
- `POST /api/accounts` — create account `{ groupId, name, persona?, tone? }`
- `PUT /api/accounts/:id` — update account
- `DELETE /api/accounts/:id` — delete account

### Core workflow (all accept optional groupId/accountId for multi-account)
- `GET /api/status`
- `GET/POST /api/settings?groupId=` — brand/product per group
- `POST /api/research` — `{ keywords, groupId? }` returns `{ batchId, sources, groupId }`
- `GET /api/sources?groupId=`
- `POST /api/topics` — `{ sourceIds, groupId? }` topic generation per group
- `GET /api/topics?groupId=`
- `POST /api/drafts` — `{ topicId, accountId?, groupId? }` draft generation per account (uses account persona)
- `GET /api/drafts?accountId=` (omit accountId for all drafts)
- `DELETE /api/drafts/:id`
- `PUT /api/drafts/:id/status`
- `PUT /api/sources/:id/bookmark`
- `POST /api/publish/prepare` — `{ draftId, accountId? }`
- `POST /api/publish/retry-image`

## UI Architecture (apps/web)

### Sidebar (App.tsx)
- Collapsible draft sub-menu under "草稿管理"
- Drafts split into "编辑中" (status=draft) and "▶ 已发布" (status=published, collapsed)
- Draft selection via `currentDraftId` in global store
- Badge shows active draft count

### Pages
- **Research** (`Research.tsx`): batch-based search results with bookmark ☆/⭐ toggle, 30-day retention filter, direct "生成选题" API call
- **Topics** (`Topics.tsx`): uses `activeSourceIds` from store for scoped topic generation; loading states on both "重新生成" and "生成草稿" buttons
- **Drafts** (`Drafts.tsx`): XHS-style editor with cover + 3 image cards, title selector, body editor, QA section, "标记已发布" button

## Safety and Product Constraints

Follow project constraints from docs and existing decisions:
- Never implement unattended final publish click
- No credential/cookie exfiltration
- No bot-like mass operations or platform bypass behavior
- High-risk content must be blocked or require explicit user confirmation
