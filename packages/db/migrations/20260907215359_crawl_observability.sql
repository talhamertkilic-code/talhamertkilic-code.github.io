CREATE TYPE "public"."crawl_outcome" AS ENUM('success', 'no_change', 'fallback_success', 'exhausted', 'skipped_politeness');--> statement-breakpoint
CREATE TYPE "public"."fallback_plan" AS ENUM('a', 'b', 'c', 'd', 'e');--> statement-breakpoint
CREATE TYPE "public"."fetch_failure_kind" AS ENUM('timeout', 'connection', 'rate_limited', 'forbidden', 'not_found', 'server_error', 'empty_parse', 'robots_excluded');--> statement-breakpoint
CREATE TABLE "crawl_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"outcome" "crawl_outcome",
	"plan_used" "fallback_plan",
	"within_window" boolean DEFAULT true NOT NULL,
	"documents_found" integer DEFAULT 0 NOT NULL,
	"documents_new" integer DEFAULT 0 NOT NULL,
	"notes_tr" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fetch_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"crawl_run_id" uuid,
	"source_id" uuid,
	"domain" text NOT NULL,
	"url" text NOT NULL,
	"plan" "fallback_plan" NOT NULL,
	"strategy" text NOT NULL,
	"http_status" integer,
	"failure_kind" "fetch_failure_kind",
	"duration_ms" integer,
	"response_bytes" integer,
	"content_hash" text,
	"identity_headers_sent" boolean DEFAULT true NOT NULL,
	"retry_after_ms" integer,
	"attempted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "robots_cache" (
	"domain" text PRIMARY KEY NOT NULL,
	"body" text,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crawl_runs" ADD CONSTRAINT "crawl_runs_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fetch_attempts" ADD CONSTRAINT "fetch_attempts_crawl_run_id_crawl_runs_id_fk" FOREIGN KEY ("crawl_run_id") REFERENCES "public"."crawl_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fetch_attempts" ADD CONSTRAINT "fetch_attempts_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "crawl_runs_source_started_idx" ON "crawl_runs" USING btree ("source_id","started_at");--> statement-breakpoint
CREATE INDEX "crawl_runs_outcome_idx" ON "crawl_runs" USING btree ("outcome","started_at");--> statement-breakpoint
CREATE INDEX "fetch_attempts_domain_time_idx" ON "fetch_attempts" USING btree ("domain","attempted_at");--> statement-breakpoint
CREATE INDEX "fetch_attempts_run_idx" ON "fetch_attempts" USING btree ("crawl_run_id");--> statement-breakpoint
CREATE INDEX "fetch_attempts_failure_idx" ON "fetch_attempts" USING btree ("failure_kind","attempted_at");