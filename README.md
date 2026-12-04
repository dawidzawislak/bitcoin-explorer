# Bitcoin Flow Explorer

Interactive Bitcoin fund-flow investigation tool (Next.js + TypeScript). It builds an
address ↔ transaction graph from blockchain data providers, overlays wallet clusters
and entity labels, and keeps **confirmed chain facts** separate from **heuristic
interpretations**. Every piece of data carries provenance.

> **Status:** Phases 1–5 are implemented: foundation, providers, manual exploration, clustering
> and labels, and automatic tracing. BullMQ workers, SSE, project persistence and export
> (Phase 6) are not implemented yet. See [Roadmap](#roadmap).

---

## Quick start

Requirements: Node 20+ (tested on 24), pnpm 10+, Docker (optional, for PostgreSQL/Redis).

```bash
pnpm install
cp .env.example .env.local     # mock providers enabled by default
pnpm dev                       # http://localhost:3000
```

With the defaults, the app runs fully offline on a deterministic **fixture dataset** (mock
provider). The header shows a `MOCK DATA` badge whenever fixture data can be served.

Fixture addresses to try (synthetic, checksum-valid; see `src/server/providers/mock/fixtures.ts`):

| Role                         | Address |
| ---------------------------- | ------- |
| Victim (unlabelled cluster)  | `bc1qkx2tuf3vp7uguqtlw6arwzqsl9d8ff5lt6la65` |
| Exchange hot wallet          | `bc1qgp6ch3zl2xacxnlj2jfk79mntdftu9naezkc77` |
| Mixer                        | `bc1qxlmlv2a4qh5dt962c5uyr3smrjpkpne45hs7x6` |
| Suspect (has a mempool tx)   | `bc1p25x7p9w70w86k9n2c4csrtffw90vqcnzcklxs8w87qtwfhj8aznsl2ecwq` |

### With PostgreSQL and Redis

```bash
pnpm infra:up                  # postgres on :5433, redis on :6380 (docker compose)
# in .env.local:
#   DATABASE_URL=postgres://bfe:bfe@localhost:5433/bfe
#   REDIS_URL=redis://localhost:6380
pnpm db:migrate
pnpm dev
```

Both are optional. Without `REDIS_URL`, the cache and rate limiters run in memory (per process).
Without `DATABASE_URL`, nothing is persisted.

---

## Development commands

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Next.js dev server |
| `pnpm build` / `pnpm start` | Production build / server |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm lint` | ESLint (Next.js config) |
| `pnpm test` | Vitest unit tests (+ integration tests when `TEST_DATABASE_URL` is set) |
| `pnpm test:e2e` | Playwright E2E (starts its own dev server on :3100 with mock providers) |
| `pnpm check` | typecheck + lint + unit tests |
| `pnpm db:generate` / `pnpm db:migrate` / `pnpm db:studio` | Drizzle migrations |
| `pnpm infra:up` / `pnpm infra:down` | Local PostgreSQL + Redis |

PostgreSQL integration tests: `TEST_DATABASE_URL=postgres://bfe:bfe@localhost:5433/bfe pnpm test`.
Project/snapshot E2E tests: `E2E_DATABASE_URL=postgres://bfe:bfe@localhost:5433/bfe pnpm test:e2e`. They delete
what they create; without the variable they are skipped, and the "no database" behaviour is tested instead.
First-time E2E setup: `pnpm exec playwright install chromium --only-shell`.
E2E runs use their own build directory (`.next-e2e`, via `NEXT_DIST_DIR`) and always use the mock provider, so they can run alongside `pnpm dev`.

---

## Configuration

All configuration is server-side and validated with Zod (`src/server/config.ts`). API keys
are never sent to the browser. Provider URLs recorded in provenance have keys redacted.

| Variable | Default | Description |
| --- | --- | --- |
| `USE_MOCK_PROVIDERS` | `false` | Enable the fixture provider. It is also enabled automatically when no real provider is. |
| `TOKENVIEW_ENABLED` / `TOKENVIEW_API_KEY` | `false` / – | Tokenview, the primary **chain data** source. It is only enabled when a key is set. |
| `TOKENVIEW_BASE_URL`, `TOKENVIEW_RATE_PER_SEC` | `https://services.tokenview.io/vipapi`, `2` | |
| `WALLETEXPLORER_ENABLED` | `false` | WalletExplorer, the primary **clustering and labels** source. Configured independently of Tokenview. It also serves `addressInfo`, `addressTransactions` and `transaction` as a **last-resort chain fallback**. Limitations of that fallback: it covers confirmed blocks only and lags the tip (provenance includes `indexedToBlock`); inputs have no outpoints (`prevTxid`/`prevVout` are null); the fee is derived as Σin − Σout; confirmations are a lower bound; there are no lifetime received/sent totals; and each transaction is a separate request (3 transaction details per page). Keep it last in `PROVIDER_PRIORITY_CHAIN`. |
| `WALLETEXPLORER_BASE_URL`, `WALLETEXPLORER_RATE_PER_SEC`, `WALLETEXPLORER_CALLER` | `https://www.walletexplorer.com/api/1`, `1`, – | The rate also spaces every HTTP request inside the adapter. `CALLER` is an optional client id appended as `caller=`. |
| `ESPLORA_ENABLED`, `ESPLORA_RATE_PER_SEC` | `false`, `5` | Esplora-compatible servers. The rate limit applies to each server. |
| `ESPLORA_BASE_URLS` | `https://blockstream.info/api,https://mempool.space/api` | Comma-separated **mainnet** Esplora servers, tried in order. Each becomes a provider instance `esplora@<host>` with its own circuit breaker, rate limit, health and provenance. `esplora` in a priority list expands to all of them. Pagination cursors can continue on another Esplora server. The deprecated `ESPLORA_BASE_URL` (a single URL), when set, replaces this list. Testnet, testnet4, signet and Liquid servers serve other chains and must not be listed here. |
| `BLOCKCHAIR_ENABLED`, `BLOCKCHAIR_API_KEY`, `BLOCKCHAIR_BASE_URL`, `BLOCKCHAIR_RATE_PER_SEC` | `false`, –, `https://api.blockchair.com/bitcoin`, `0.5` | |
| `PROVIDER_PRIORITY_CHAIN` | `tokenview,esplora,blockchair,walletexplorer,mock` | Order (and fallback chain) for `addressInfo`, `addressTransactions` and `transaction`. |
| `PROVIDER_PRIORITY_ATTRIBUTION` | `walletexplorer,mock` | Order for `walletCluster`, `clusterAddresses` and `addressLabels`. |
| `PROVIDER_TIMEOUT_MS` | `10000` | Per-request timeout. |
| `PROVIDER_MAX_RETRIES`, `PROVIDER_RETRY_BASE_DELAY_MS` | `2`, `300` | Retries for retryable errors (timeout, 429, 5xx), with exponential backoff and jitter. `Retry-After` is honoured. |
| `PROVIDER_RATE_LIMIT_MAX_WAIT_MS` | `2000` | Maximum wait for a local rate-limit token before falling back to the next provider. |
| `CIRCUIT_BREAKER_FAILURE_THRESHOLD`, `CIRCUIT_BREAKER_RESET_MS` | `5`, `30000` | Consecutive failures before a provider is skipped, and the cool-down before a trial call. |
| `API_RATE_PER_SEC`, `API_RATE_BURST` | `10`, `30` | Per-client (IP) API rate limit. |
| `ATTRIBUTION_CACHE_DAYS` | `7` | How long WalletExplorer clusters and labels are kept in the PostgreSQL cache. |
| `INVESTIGATOR_ID` | `investigator` | Recorded as `verifiedBy` on label verifications. There is no authentication yet. |
| `DATABASE_URL` | – | PostgreSQL. When unset, persistence is disabled. |
| `REDIS_URL` | – | Redis. When unset, cache and rate limiting run in memory. |

### Provider setup examples

**Live, keyless (Esplora for chain data, WalletExplorer for clusters):**

```env
USE_MOCK_PROVIDERS=false
ESPLORA_ENABLED=true
WALLETEXPLORER_ENABLED=true
PROVIDER_PRIORITY_CHAIN=esplora
PROVIDER_PRIORITY_ATTRIBUTION=walletexplorer
```

**Recommended production setup (Tokenview primary, Esplora and Blockchair as fallbacks):**

```env
TOKENVIEW_ENABLED=true
TOKENVIEW_API_KEY=…
ESPLORA_ENABLED=true
BLOCKCHAIR_ENABLED=true
WALLETEXPLORER_ENABLED=true
PROVIDER_PRIORITY_CHAIN=tokenview,esplora,blockchair
```

The Providers tab in the bottom panel (or `GET /api/providers/health?probe=true`) shows the
routing, circuit-breaker state, latency and last error for each provider.

---

## Architecture

```
src/
  domain/                 Pure, framework-free domain (shared by server and client)
    models.ts             AddressNode, BitcoinTransaction, AddressCluster, Entity, AddressLabel,
                          GraphNode, GraphEdge, Project, GraphSnapshot, ExplorationJob, Provenance
    money.ts              Integer-satoshi arithmetic; exact BTC-decimal → sats parsing
    address.ts            base58check / bech32 / bech32m validation (BIP-173/350)
    graph.ts              Bipartite address↔tx links, counterparties, dedup/merge, address projection
    cluster-colors.ts     Deterministic cluster colours, entity-category styles
    serialization.ts      bigint-safe JSON (wire format and lossless cache format)
  server/
    config.ts             Zod-validated env
    providers/
      types.ts            BitcoinDataProvider, ProviderCapabilities, ProviderHealth, ProviderError
      registry.ts         ProviderRegistry
      manager.ts          ProviderManager: capability routing, fallback, timeout, retries,
                          circuit breaker, rate limiting, caching, provenance
      normalization/      DataNormalizationService + per-provider pure normalisers (Zod-validated)
      adapters/           Tokenview, WalletExplorer, Esplora, Blockchair (HTTP only)
      mock/               Fixture dataset + MockProvider
      factory.ts          Composition root (config → registry → manager)
    infra/                Cache (memory/Redis), token-bucket rate limiter (memory/Redis Lua),
                          circuit breaker
    db/                   Drizzle schema, client, write-through ChainDataRepository
    services/             Address service (parallel info/cluster/label fetch with data gaps)
    api/http.ts           Validation, error mapping, per-client rate limit, bigint JSON
  app/api/…               Route handlers
  features/
    graph/                Renderer-agnostic RenderGraph model + React Flow renderer
    investigation/        Zustand store, actions, sidebar, canvas, bottom panel
```

### Key design decisions

- **UTXO semantics.** The canonical graph is bipartite: `address → (input) → tx → (output) → address`,
  with vin/vout indices and outpoints preserved. The *Address only* view is a projection whose
  edges mean "source was an input and target an output of the same transaction". It never
  claims that source funded target, and the UI says so. Value-flow allocation (proportional or
  FIFO) will be a separate, clearly labelled heuristic (Phase 5).
- **Money.** Satoshis are `bigint` end-to-end, `BIGINT` in PostgreSQL, and decimal strings on the
  wire. Provider BTC decimals, including WalletExplorer's floats in scientific notation such as
  `6.0e-6`, are parsed exactly; sub-satoshi precision is rejected.
- **Provenance.** Every chain object, cluster and label carries a `Provenance` record: provider,
  `reported`/`inferred`/`user`, fetch time, cache hit, the fallback chain, and the heuristic name.
  Failed lookups are returned as explicit `gaps` rather than shown as empty data.
- **Facts vs heuristics.** Clusters have an `origin` (`provider-reported` or `locally-inferred`), a
  heuristic name and a confidence score. Labels start unverified (`verifiedAt: null`), and label
  categories are keyword-inferred. Clusters and entities are separate concepts. Assignments from
  every cluster provider are kept, each with its own source.
- **Circuit breakers** are kept per provider *and* capability group (chain data vs attribution), so slow
  fallback chain calls to WalletExplorer cannot block its cluster and label lookups.
- **Provider abstraction.** Providers declare capabilities. The manager selects providers per
  capability in configured priority order. Not-found responses don't trip the circuit breaker.
  Pagination cursors are prefixed with the provider id, so page 2 is always fetched from the
  provider that served page 1.
- **Caching and reorgs.** Address info is cached for 10 minutes and address tx pages for 2 minutes.
  Mempool transactions are cached for 30 seconds, transactions with fewer than 6 confirmations
  for 5 minutes, and deeper confirmations for 7 days. Clusters and labels are cached for 24 hours.
  Re-upserts in PostgreSQL overwrite block height, block hash and status.
- **Rendering isolation.** UI state is converted to a renderer-agnostic `RenderGraph` by a pure
  function. React Flow implements the small `GraphRendererProps` contract, so a Cytoscape.js
  renderer can be added without touching the store or the domain.

### Manual exploration

Right-click an address node to see these actions:
- explore incoming, outgoing or both directions
- explore with custom filters
- show cluster addresses
- find a path to another address
- show address details
- list transactions
- open in an external explorer
- remove from the graph

The sidebar's *Manual exploration* section holds the default filters:
- time range: last 24 h, 7 d, 30 d, last year, all history, or a custom range in UTC days
- minimum and maximum BTC amount
- minimum confirmations
- maximum number of transactions
- include mempool
- don't add known entities

Semantics (`src/domain/explore.ts`):
- A transaction is **outgoing** for address A if A is one of its inputs, and **incoming** if A
  appears only among its outputs.
- The amount filters (Min/Max BTC) apply **per counterparty**, as in tracing. A counterparty is kept
  if the value it received (outgoing) or contributed as input (incoming) in that transaction is within
  range. Transactions without any in-range counterparty are dropped. With a bound set, only the focus
  address and the in-range counterparties become nodes; transaction nodes show the rest as "+N not on graph".
- Mempool transactions have no block time; date filters treat them as "now".
- The server pages through history newest-first. It stops when `maxTransactions` is reached, after
  8 provider pages, at the end of history, or once a whole page is older than `dateFrom`.
  Truncation is reported.
- Expanding never removes nodes, and transactions and addresses are deduplicated.
- At most 30 new address nodes are added per exploration, highest value first. Transaction nodes
  show "+N not on graph" for the rest, and the full input/output list is in the Transaction tab.
- *Don't add known entities* checks up to 25 counterparties for labels. Counterparties whose
  check was skipped or failed (for example, rate-limited) are still added, and this is reported.
- *Find path* runs a BFS over the transactions already **loaded** in the graph, in the
  input → output direction, and falls back to undirected connectivity (reported as such).
  A path is a chain of transactions, not proof that specific funds moved along it.

### Clustering, entities and labels

- **Clusters** group addresses believed to be under common control. Two sources:
  - **Provider-reported** (WalletExplorer): `origin: provider-reported`, confidence 0.7.
  - **Locally inferred** (`src/domain/clustering.ts`): common-input-ownership over the
    transactions loaded in the graph, using union-find. CoinJoin-like transactions are skipped:
    those with at least 3 equal-value outputs and at least half as many equal outputs as distinct
    input addresses. These clusters have `origin: locally-inferred` and confidence 0.5, and keep
    the transactions that link them as evidence.
  - The sidebar's *Colour by* switch selects **Provider**, **Inferred** or **None**. Colours are
    deterministic per cluster id; unclustered addresses are grey.
  - Each cluster can be hidden (eye icon) or focused (crosshair: everything else is dimmed).
- **Entities** are *who* an address is attributed to, and are a separate concept from clusters
  (`src/domain/entities.ts`). An entity's id comes from its normalised label name
  (`entity:bitstamp.net`), so the same name from different sources maps to the same entity.
  `AddressNode.entityId` follows the address's primary label: verified first, then investigator
  labels, then the highest provider confidence. Entity categories can be hidden with the
  category filter chips.
- **Labels and verification:**
  - Provider labels always start **unverified**.
  - Investigators can add their own labels (`source: "user"`) and verify or unverify any label
    with an evidence note. `verifiedAt` and `verifiedBy` (`INVESTIGATOR_ID`) are recorded.
  - Provider refreshes never overwrite investigator fields.
  - Storage: the `address_labels` and `entities` tables when `DATABASE_URL` is set. Otherwise the
    data is kept in **server memory and lost on restart**; the UI warns about this.

### Automatic tracing

The engine is a breadth-first search over the provider abstraction (`src/server/tracing/engine.ts`).
Start it from the sidebar (*New trace…*) or from a node's *Trace from this address…*.

- **Inputs:**
  - one or more sources; optional destinations; *stop at targets*
  - direction: outgoing, incoming or both; max depth
  - time, amount, confirmation and mempool filters
  - limits: max addresses, max transactions, max transactions per address, time limit
  - counterparty strategy
  - **stop categories**
- **Stop categories (default: exchange and mixer):** an address whose labels carry a stop category
  (provider or investigator labels) is recorded as a **terminal** with its path, but its
  transactions are never expanded. Source addresses are never stopped. If a label lookup fails
  (for example, rate-limited), the address is expanded and the failure is reported, so a missed
  stop is visible.
- **Amount filters (Min/Max BTC)** apply **per counterparty edge**: an address is followed only if the
  value it received (outgoing traces) or contributed as input (incoming traces) in that transaction is
  within range. Edges with an unknown input value are not followed when a bound is set. Transactions
  without any in-range edge are left out of the result, and skipped edges are counted in
  `stats.edgesOutOfRange`. Manual exploration uses the same per-counterparty rule.
- **Counterparty strategy:** `all` follows every counterparty; `largest` follows only the
  largest output or input (a follow-the-money heuristic that limits fan-out).
- **Execution:**
  - Each level is processed concurrently and merged in a fixed order, so results are deterministic.
  - Each address is visited once, at its shortest depth.
  - Limits, timeout and cancellation end the trace with a **partial result** and a `stopReason`
    (`completed`, `max_depth`, `max_addresses`, `max_transactions`, `timeout`, `cancelled` or
    `targets_found`).
  - A provider error on one address is recorded, and the trace continues.
- **Paths** are reconstructed from parent pointers and stored in fund-flow order, which for
  incoming traces is reversed. A path is a structural chain of transactions, not proof that
  specific coins moved along it.
- **Value estimate** (`src/domain/tracing.ts`, `estimateProportionalFlow`): proportional
  ("haircut") allocation per hop: `carried' = out(next) × min(carried, in(addr)) / Σin`. It is
  always shown as *"Estimated (heuristic, proportional)… not a blockchain fact"*. It is omitted
  when input values are unknown or a path mixes directions.
- **Jobs:** `POST /api/graph/trace` returns `202 {jobId}`. The UI polls the job's progress (depth,
  processed/discovered addresses, transactions, elapsed time), can cancel it, and merges the result
  into the graph. Only traced addresses are added; transaction nodes show "+N not on graph" for the
  rest. Addresses are laid out in depth columns, with source/target/stop badges, and paths are
  highlighted. Jobs run in-process (`InProcessJobRunner`, at most 2 concurrent, the last 100 kept
  in memory). Phase 6 replaces this with BullMQ behind the same `JobRunner` interface.
- **Reviewing results:**
  - Every stop, found target and path has **View path**. It expands the chain step by step: each
    address with its label and role, then the transaction to the next step with the amount the
    address put in and the amount paid to the next address. It also highlights the path and zooms
    the graph to it. The amounts are facts read from the transactions; the proportional estimate is
    shown separately and labelled.
  - **Only show addresses on paths** hides every address and transaction that is not on a
    source → target or source → stop path of that trace, including anything not from the trace.
    **Show only this path** narrows the graph to a single path. A banner on the canvas shows that the
    filter is active; *Show all* clears it.
- **Server-side caps:** 20 sources, 50 targets, depth 8, 1000 addresses, 5000 transactions,
  200 transactions per address, 15 minutes.

### Layout, export and projects

- **Automatic layout** (`src/features/graph/layout.ts`, dagre): a layered left → right layout that
  follows fund flow (input addresses → transaction → output addresses). It is deterministic and has
  no overlaps.
  - *Auto layout* on the graph toolbar arranges the visible nodes.
  - *on change* (default on) re-runs it whenever nodes are added or removed, but not when you drag
    nodes.
  - Opening a snapshot or importing a file keeps the saved positions and turns *on change* off.
- **Export** (header → Export):
  - **Investigation (JSON)**: a self-contained file (`format: bitcoin-flow-explorer/investigation`,
    `version: 1`) with the graph, node positions, address details, transactions, labels, clusters,
    trace results and exploration history. Satoshis are decimal strings, and provenance is kept
    everywhere. It can be imported back; imported files are validated (addresses, txids, integer
    satoshi strings, structure).
  - **CSV**: addresses, transactions, inputs & outputs (exact UTXO rows) and trace paths (one row per
    step, with the per-hop amount and the estimate flagged as a heuristic).
  - Cells that could be read as spreadsheet formulas are neutralised, because labels come from
    external providers.
- **Projects and snapshots** (header → project menu; requires PostgreSQL):
  - Create a project, then save snapshots of the current investigation and reopen them later.
  - A snapshot stores the full investigation file (`graph_snapshots.state`, JSONB), so it opens
    exactly as saved, **without re-querying providers**. Provenance shows when each fact was fetched.
  - Deleting a project deletes its snapshots.
  - Without `DATABASE_URL` the API returns `503 persistence_disabled`, and the UI explains how to
    enable it.

### Attribution performance (clusters and labels)

- **Batch lookups:** WalletExplorer `addresses-lookup` returns up to 100 addresses per request
  (`getAttributionBatch`). `ProviderManager.prefetchAttribution` stores the results under the same
  cache keys as single lookups. The UI fetches clusters and labels for newly added addresses in one
  `POST /api/attribution` call, then loads balances per address in the background. Each BFS level of
  a trace is prefetched in one batch before exchange/mixer stops are checked.
- **Persistent cache:** `TieredCache` = memory/Redis + PostgreSQL (`kv_cache`) for `walletCluster`,
  `addressLabels` and `clusterAddresses`. These entries are kept for `ATTRIBUTION_CACHE_DAYS` (default 7)
  and survive server and Redis restarts. Expired rows are swept lazily.

### Session persistence and autosave

- A **local draft** of the full investigation is kept in `localStorage` (about 1.5 s after each
  change, and on tab close). It is validated and restored on page load; the restore toast offers
  *Start fresh*.
- The **current project** is remembered. While a project is selected, an **autosave snapshot** is
  written to the server about 8 s after changes. It is a single snapshot per project, overwritten in
  place and marked *auto* in the snapshot list. If the local draft is missing (for example, it was too
  large for browser storage), the project's autosave is restored instead.
- The header shows the save status.

### API (implemented)

| Method & path | Description |
| --- | --- |
| `POST /api/addresses` `{address}` | Validate and resolve an address: info, clusters, labels, gaps and provenance |
| `GET /api/addresses/:address` | Same, as a GET |
| `GET /api/addresses/:address/transactions?cursor&limit&includeMempool` | Paged transactions (full vin/vout) |
| `GET /api/addresses/:address/cluster` | Cluster assignments from every attribution provider |
| `GET /api/addresses/:address/labels` | Provider labels merged with investigator labels and verifications |
| `POST /api/addresses/:address/labels` | Add an investigator label. Body: `{name, category, note?, verified?}` |
| `DELETE /api/addresses/:address/labels?name=` | Remove an investigator label (provider labels cannot be deleted) |
| `POST /api/addresses/:address/labels/verify` | Verify or unverify any existing label. Body: `{source, name, verified, note?}` |
| `GET /api/clusters/:clusterId/addresses?offset&limit` | Addresses in a provider cluster |
| `GET /api/transactions/:txid` | Transaction, provenance, attempts and consistency issues |
| `POST /api/graph/explore` | Expand an address in a direction. Body: `{address, direction: incoming\|outgoing\|both, dateFrom?, dateTo? (ISO-8601), minAmountSats?, maxAmountSats? (integer strings), minConfirmations?, maxTransactions? (≤200, default 50), includeMempool?, excludeKnownEntities?}` |
| `POST /api/graph/trace` | Start a trace job. Body: `{startAddresses[], targetAddresses?[], maxDepth, direction, dateFrom?, dateTo?, minAmountSats?, maxAmountSats?, minConfirmations?, includeMempool?, maxAddresses, maxTransactions, maxTransactionsPerAddress, maxExecutionTimeMs, stopAtTargets, stopAtCategories[], strategy}`. Returns `202 {jobId}` |
| `GET /api/jobs/:jobId` | Job status and progress |
| `POST /api/jobs/:jobId/cancel` | Cancel a job. A running trace keeps its partial result |
| `GET /api/jobs/:jobId/result` | Result once finished (partial if cancelled or timed out) |
| `GET /api/projects` · `POST /api/projects` | List projects (with snapshot counts) / create one. Body: `{name, description?}` |
| `GET` · `PATCH` · `DELETE /api/projects/:projectId` | Project with its snapshot list / rename / delete (cascades to snapshots) |
| `POST /api/projects/:projectId/snapshots` | Save a snapshot. Body: `{name, state: <investigation file>}`, at most 25 MB |
| `GET` · `DELETE /api/projects/:projectId/snapshots/:snapshotId` | Snapshot payload / delete |
| `POST /api/attribution` | Clusters and labels for up to 500 addresses (batch). Body: `{addresses[]}` |
| `PUT /api/projects/:projectId/autosave` | Overwrite the project's autosave snapshot. Body: `{state}` |
| `GET /api/providers/health?probe=true` | Provider health and routing |

Errors use the shape `{ error: { code, message, details } }`. Status codes: invalid input 400,
not found everywhere 404, all providers failed 502, rate limited 429.

---

## Testing

- **Unit tests (Vitest):** money parsing, BIP-173/350 address vectors, bipartite graph and
  projection, normalisers against recorded provider-shaped JSON (`tests/fixtures/*`), adapters
  with a stubbed `fetch` (URL construction, key redaction, 429/5xx mapping), ProviderManager
  (fallback, retries, timeouts, circuit breaker, cache, rate-limit skip, cursor pinning), infra,
  fixture-dataset consistency (fee = Σin − Σout, no double spends, balance = UTXO sum), render
  model and store.
- **Integration (Vitest + PostgreSQL):** repository round-trip and reorg re-upsert.
- **E2E (Playwright):** add and validate addresses, provenance, clusters and labels display,
  adding transactions to the graph, view toggle, context menu, provider health.

---

## Roadmap

- [x] **Phase 1:** Next.js/TS/Tailwind/shadcn, PostgreSQL schema, domain model, layout, graph canvas, manual add/remove.
- [x] **Phase 2:** Provider interfaces, Tokenview, WalletExplorer, Esplora, Blockchair, normalisation, fallback, caching.
- [x] **Phase 3:** Context-menu exploration (incoming/outgoing/both), time/amount/confirmation/mempool/entity filters, graph expansion, path finding in the loaded graph, cluster address list.
- [x] **Phase 4:** WalletExplorer clusters and cluster addresses, local common-input-ownership clustering, deterministic colours with a colour-mode switch, entities, investigator labels and verification, cluster/category filtering.
- [x] **Phase 5:** BFS tracing engine (multiple sources, optional targets, depth/direction/limits, stop at exchange/mixer, counterparty strategies, cancellation, progress), path detection, proportional allocation estimate.
- [ ] **Phase 6:**
  - [x] automatic layout
  - [x] JSON/CSV export and JSON import
  - [x] projects and snapshots
  - [ ] BullMQ workers and resumable jobs
  - [ ] SSE progress
  - [ ] large-graph rendering optimisations
- [ ] **Phase 7:** Monitoring and deployment documentation.

### Known limitations

- Tokenview has not been exercised against the live API (no key was available). Its normaliser
  follows the documented response format and is covered by fixture tests. Esplora and
  WalletExplorer were checked against their live APIs.
- Tokenview pagination is capped at 50 pages of 50 txs by the API.
- Keyless Blockchair is heavily rate-limited (HTTP 430 temporarily blacklists the IP). Use it only as a
  throttled last-resort fallback, or with an API key.
- WalletExplorer allows about 1 request/s, so loading cluster/label details for many new nodes is slow.
  The client loads them in a queue with concurrency 2. Nodes show neutral colours until their data arrives.
- Local clustering only sees the transactions loaded in the graph, so its clusters grow as you explore.
  The CoinJoin filter is a simple equal-output rule and cannot detect PayJoin.
- There is no user model yet: every verification is attributed to `INVESTIGATOR_ID`.
- Trace jobs run in-process and are lost on server restart. They are not resumable until the BullMQ
  worker lands in Phase 6.
- Exchange/mixer stops depend on label lookups. WalletExplorer's ~1 req/s limit means some lookups fail
  on large traces. Failures are counted in the result, and the affected addresses are expanded.
- Layout is a simple collision-avoiding placement. Very large explorations still produce tall columns;
  automatic layout is planned for Phase 6.
- Only mainnet is supported by the configured providers. The validator also accepts
  testnet/regtest addresses, but the API rejects them.
- The in-memory cache and rate limiter are per process. Use Redis for multi-instance deployments.
