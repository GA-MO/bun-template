DROP INDEX "notes_newest_first_idx";--> statement-breakpoint
ALTER TABLE "notes" ALTER COLUMN "id" DROP DEFAULT;