-- entities.id becomes a deterministic text id (`entity:<normalised name>`); the FK must be
-- dropped while both column types change, then recreated.
ALTER TABLE "address_labels" DROP CONSTRAINT IF EXISTS "address_labels_entity_id_entities_id_fk";--> statement-breakpoint
ALTER TABLE "entities" ALTER COLUMN "id" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "entities" ALTER COLUMN "id" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "address_labels" ALTER COLUMN "entity_id" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "address_labels" ADD CONSTRAINT "address_labels_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entities"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "address_labels" ADD COLUMN "verified_by" text;--> statement-breakpoint
ALTER TABLE "address_labels" ADD COLUMN "note" text;
