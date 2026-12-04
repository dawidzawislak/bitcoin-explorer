import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * PostgreSQL schema. Monetary columns are BIGINT satoshis (mode "bigint" → JS bigint).
 * Every externally sourced row stores `provider` + `fetched_at` (provenance).
 */

const sats = (name: string) => bigint(name, { mode: "bigint" });
const ts = (name: string) => timestamp(name, { withTimezone: true });

export const txStatus = pgEnum("tx_status", ["confirmed", "mempool"]);
export const clusterOrigin = pgEnum("cluster_origin", ["provider-reported", "locally-inferred"]);
export const entityCategory = pgEnum("entity_category", [
  "exchange",
  "service",
  "mining_pool",
  "known_wallet",
  "mixer",
  "gambling",
  "marketplace",
  "other",
]);
export const jobStatus = pgEnum("job_status", ["queued", "running", "completed", "failed", "cancelled"]);
export const jobKind = pgEnum("job_kind", ["explore", "trace"]);

export const projects = pgTable("projects", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  description: text("description"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const graphSnapshots = pgTable(
  "graph_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    viewMode: text("view_mode").notNull().default("bipartite"),
    addresses: text("addresses").array().notNull().default(sql`'{}'::text[]`),
    txids: text("txids").array().notNull().default(sql`'{}'::text[]`),
    /** GraphNode[] — node positions & visual state. */
    nodes: jsonb("nodes").notNull().default(sql`'[]'::jsonb`),
    /**
     * Full self-contained investigation file (features/export/investigation-file, format v1):
     * address details, transactions, traces — so a snapshot opens without re-querying providers.
     */
    state: jsonb("state"),
    /** The project's single autosave snapshot (overwritten in place). */
    isAutosave: boolean("is_autosave").notNull().default(false),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("graph_snapshots_project_idx").on(t.projectId),
    uniqueIndex("graph_snapshots_one_autosave_per_project").on(t.projectId).where(sql`${t.isAutosave}`),
  ],
);

export const addresses = pgTable("addresses", {
  address: text("address").primaryKey(),
  network: text("network").notNull(),
  balanceSats: sats("balance_sats"),
  totalReceivedSats: sats("total_received_sats"),
  totalSentSats: sats("total_sent_sats"),
  txCount: integer("tx_count"),
  firstSeenAt: ts("first_seen_at"),
  lastSeenAt: ts("last_seen_at"),
  provider: text("provider").notNull(),
  fetchedAt: ts("fetched_at").notNull(),
});

export const transactions = pgTable(
  "transactions",
  {
    txid: text("txid").primaryKey(),
    status: txStatus("status").notNull(),
    blockHeight: integer("block_height"),
    blockHash: text("block_hash"),
    timestamp: ts("timestamp"),
    confirmations: integer("confirmations"),
    feeSats: sats("fee_sats"),
    complete: boolean("complete").notNull(),
    provider: text("provider").notNull(),
    fetchedAt: ts("fetched_at").notNull(),
    provenance: jsonb("provenance").notNull(),
  },
  (t) => [index("transactions_block_height_idx").on(t.blockHeight), index("transactions_timestamp_idx").on(t.timestamp)],
);

export const txInputs = pgTable(
  "tx_inputs",
  {
    txid: text("txid")
      .notNull()
      .references(() => transactions.txid, { onDelete: "cascade" }),
    idx: integer("idx").notNull(),
    prevTxid: text("prev_txid"),
    prevVout: integer("prev_vout"),
    address: text("address"),
    valueSats: sats("value_sats"),
    isCoinbase: boolean("is_coinbase").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.txid, t.idx] }), index("tx_inputs_address_idx").on(t.address)],
);

export const txOutputs = pgTable(
  "tx_outputs",
  {
    txid: text("txid")
      .notNull()
      .references(() => transactions.txid, { onDelete: "cascade" }),
    idx: integer("idx").notNull(),
    address: text("address"),
    valueSats: sats("value_sats").notNull(),
    scriptType: text("script_type"),
    spentByTxid: text("spent_by_txid"),
  },
  (t) => [primaryKey({ columns: [t.txid, t.idx] }), index("tx_outputs_address_idx").on(t.address)],
);

export const clusters = pgTable("clusters", {
  /** `${provider}:${externalClusterId}` */
  id: text("id").primaryKey(),
  provider: text("provider").notNull(),
  externalClusterId: text("external_cluster_id").notNull(),
  label: text("label"),
  confidence: real("confidence").notNull(),
  origin: clusterOrigin("origin").notNull(),
  heuristic: text("heuristic"),
  addressCount: integer("address_count"),
  fetchedAt: ts("fetched_at").notNull(),
});

export const clusterAssignments = pgTable(
  "cluster_assignments",
  {
    address: text("address").notNull(),
    clusterId: text("cluster_id")
      .notNull()
      .references(() => clusters.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    origin: clusterOrigin("origin").notNull(),
    fetchedAt: ts("fetched_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.address, t.clusterId] }), index("cluster_assignments_cluster_idx").on(t.clusterId)],
);

export const entities = pgTable("entities", {
  /** Deterministic id derived from the normalised name (`entity:<key>`), see domain/entities. */
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  category: entityCategory("category").notNull(),
});

export const addressLabels = pgTable(
  "address_labels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    address: text("address").notNull(),
    name: text("name").notNull(),
    category: entityCategory("category").notNull(),
    source: text("source").notNull(),
    confidence: doublePrecision("confidence").notNull(),
    verifiedAt: ts("verified_at"),
    verifiedBy: text("verified_by"),
    note: text("note"),
    entityId: text("entity_id").references(() => entities.id, { onDelete: "set null" }),
    fetchedAt: ts("fetched_at").notNull(),
  },
  (t) => [uniqueIndex("address_labels_unique").on(t.address, t.source, t.name), index("address_labels_address_idx").on(t.address)],
);

/**
 * Persistent key/value cache (second tier behind memory/Redis). Used for slow, rate-limited
 * attribution data (WalletExplorer clusters/labels) so it survives restarts.
 */
export const kvCache = pgTable(
  "kv_cache",
  {
    key: text("key").primaryKey(),
    /** Tagged JSON (bigint-safe), see domain/serialization. */
    value: text("value").notNull(),
    expiresAt: ts("expires_at").notNull(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("kv_cache_expires_idx").on(t.expiresAt)],
);

export const explorationJobs = pgTable(
  "exploration_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    kind: jobKind("kind").notNull(),
    status: jobStatus("status").notNull().default("queued"),
    params: jsonb("params").notNull(),
    progress: jsonb("progress").notNull().default(sql`'{}'::jsonb`),
    error: text("error"),
    createdAt: ts("created_at").notNull().defaultNow(),
    startedAt: ts("started_at"),
    finishedAt: ts("finished_at"),
  },
  (t) => [index("exploration_jobs_status_idx").on(t.status)],
);
