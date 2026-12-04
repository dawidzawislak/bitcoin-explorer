CREATE TYPE "public"."cluster_origin" AS ENUM('provider-reported', 'locally-inferred');--> statement-breakpoint
CREATE TYPE "public"."entity_category" AS ENUM('exchange', 'service', 'mining_pool', 'known_wallet', 'mixer', 'gambling', 'marketplace', 'other');--> statement-breakpoint
CREATE TYPE "public"."job_kind" AS ENUM('explore', 'trace');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('queued', 'running', 'completed', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."tx_status" AS ENUM('confirmed', 'mempool');--> statement-breakpoint
CREATE TABLE "address_labels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"address" text NOT NULL,
	"name" text NOT NULL,
	"category" "entity_category" NOT NULL,
	"source" text NOT NULL,
	"confidence" double precision NOT NULL,
	"verified_at" timestamp with time zone,
	"entity_id" uuid,
	"fetched_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "addresses" (
	"address" text PRIMARY KEY NOT NULL,
	"network" text NOT NULL,
	"balance_sats" bigint,
	"total_received_sats" bigint,
	"total_sent_sats" bigint,
	"tx_count" integer,
	"first_seen_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone,
	"provider" text NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cluster_assignments" (
	"address" text NOT NULL,
	"cluster_id" text NOT NULL,
	"provider" text NOT NULL,
	"origin" "cluster_origin" NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "cluster_assignments_address_cluster_id_pk" PRIMARY KEY("address","cluster_id")
);
--> statement-breakpoint
CREATE TABLE "clusters" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"external_cluster_id" text NOT NULL,
	"label" text,
	"confidence" real NOT NULL,
	"origin" "cluster_origin" NOT NULL,
	"heuristic" text,
	"address_count" integer,
	"fetched_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"category" "entity_category" NOT NULL
);
--> statement-breakpoint
CREATE TABLE "exploration_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid,
	"kind" "job_kind" NOT NULL,
	"status" "job_status" DEFAULT 'queued' NOT NULL,
	"params" jsonb NOT NULL,
	"progress" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "graph_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"view_mode" text DEFAULT 'bipartite' NOT NULL,
	"addresses" text[] DEFAULT '{}'::text[] NOT NULL,
	"txids" text[] DEFAULT '{}'::text[] NOT NULL,
	"nodes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"txid" text PRIMARY KEY NOT NULL,
	"status" "tx_status" NOT NULL,
	"block_height" integer,
	"block_hash" text,
	"timestamp" timestamp with time zone,
	"confirmations" integer,
	"fee_sats" bigint,
	"complete" boolean NOT NULL,
	"provider" text NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	"provenance" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tx_inputs" (
	"txid" text NOT NULL,
	"idx" integer NOT NULL,
	"prev_txid" text,
	"prev_vout" integer,
	"address" text,
	"value_sats" bigint,
	"is_coinbase" boolean DEFAULT false NOT NULL,
	CONSTRAINT "tx_inputs_txid_idx_pk" PRIMARY KEY("txid","idx")
);
--> statement-breakpoint
CREATE TABLE "tx_outputs" (
	"txid" text NOT NULL,
	"idx" integer NOT NULL,
	"address" text,
	"value_sats" bigint NOT NULL,
	"script_type" text,
	"spent_by_txid" text,
	CONSTRAINT "tx_outputs_txid_idx_pk" PRIMARY KEY("txid","idx")
);
--> statement-breakpoint
ALTER TABLE "address_labels" ADD CONSTRAINT "address_labels_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entities"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cluster_assignments" ADD CONSTRAINT "cluster_assignments_cluster_id_clusters_id_fk" FOREIGN KEY ("cluster_id") REFERENCES "public"."clusters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exploration_jobs" ADD CONSTRAINT "exploration_jobs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "graph_snapshots" ADD CONSTRAINT "graph_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tx_inputs" ADD CONSTRAINT "tx_inputs_txid_transactions_txid_fk" FOREIGN KEY ("txid") REFERENCES "public"."transactions"("txid") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tx_outputs" ADD CONSTRAINT "tx_outputs_txid_transactions_txid_fk" FOREIGN KEY ("txid") REFERENCES "public"."transactions"("txid") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "address_labels_unique" ON "address_labels" USING btree ("address","source","name");--> statement-breakpoint
CREATE INDEX "address_labels_address_idx" ON "address_labels" USING btree ("address");--> statement-breakpoint
CREATE INDEX "cluster_assignments_cluster_idx" ON "cluster_assignments" USING btree ("cluster_id");--> statement-breakpoint
CREATE INDEX "exploration_jobs_status_idx" ON "exploration_jobs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "graph_snapshots_project_idx" ON "graph_snapshots" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "transactions_block_height_idx" ON "transactions" USING btree ("block_height");--> statement-breakpoint
CREATE INDEX "transactions_timestamp_idx" ON "transactions" USING btree ("timestamp");--> statement-breakpoint
CREATE INDEX "tx_inputs_address_idx" ON "tx_inputs" USING btree ("address");--> statement-breakpoint
CREATE INDEX "tx_outputs_address_idx" ON "tx_outputs" USING btree ("address");