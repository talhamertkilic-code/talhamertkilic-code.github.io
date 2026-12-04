CREATE TYPE "public"."draft_status" AS ENUM('pending_review', 'edited', 'approved', 'queued', 'sent', 'discarded');--> statement-breakpoint
CREATE TYPE "public"."lifecycle_state" AS ENUM('active', 'archived', 'purged');--> statement-breakpoint
CREATE TYPE "public"."recipient_selection" AS ENUM('suggested', 'added_by_lawyer', 'removed_by_lawyer');--> statement-breakpoint
CREATE TABLE "document_tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"audience" text NOT NULL,
	"topics" text[] NOT NULL,
	"urgency" text NOT NULL,
	"effective_from" timestamp with time zone,
	"confidence" integer NOT NULL,
	"classifier_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_tags_document_unique" UNIQUE("document_id")
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"source_url" text NOT NULL,
	"fetched_from_url" text,
	"title" text NOT NULL,
	"official_ref" text,
	"published_at" timestamp with time zone,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retrieved_via" text NOT NULL,
	"body_text" text,
	"content_hash" text NOT NULL,
	"lifecycle" "lifecycle_state" DEFAULT 'active' NOT NULL,
	"body_purged_at" timestamp with time zone,
	"effective_until" timestamp with time zone,
	"superseded_by_document_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documents_content_hash_unique" UNIQUE("content_hash")
);
--> statement-breakpoint
CREATE TABLE "draft_recipients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"draft_id" uuid NOT NULL,
	"recipient_id" uuid NOT NULL,
	"selection" "recipient_selection" DEFAULT 'suggested' NOT NULL,
	"match_reason" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"decided_by_user_id" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "draft_recipients_draft_recipient_unique" UNIQUE("draft_id","recipient_id")
);
--> statement-breakpoint
CREATE TABLE "draft_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"draft_id" uuid NOT NULL,
	"edited_by_user_id" uuid,
	"body_before" text,
	"body_after" text NOT NULL,
	"revision_no" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "draft_revisions_draft_no_unique" UNIQUE("draft_id","revision_no")
);
--> statement-breakpoint
CREATE TABLE "drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"summary_id" uuid NOT NULL,
	"status" "draft_status" DEFAULT 'pending_review' NOT NULL,
	"body_tr" text,
	"subject_tr" text,
	"approved_by_user_id" uuid,
	"approved_at" timestamp with time zone,
	"discarded_at" timestamp with time zone,
	"discard_reason" text,
	"lifecycle" "lifecycle_state" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "drafts_org_summary_unique" UNIQUE("org_id","summary_id")
);
--> statement-breakpoint
CREATE TABLE "raw_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"content_type" text NOT NULL,
	"storage_key" text NOT NULL,
	"byte_size" integer NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "summaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"style" text NOT NULL,
	"audience" text NOT NULL,
	"body_tr" text,
	"subject_tr" text,
	"prompt_version" text NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"lifecycle" "lifecycle_state" DEFAULT 'active' NOT NULL,
	"body_purged_at" timestamp with time zone,
	"use_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "summaries_doc_style_audience_version_unique" UNIQUE("document_id","style","audience","prompt_version")
);
--> statement-breakpoint
CREATE TABLE "summary_citations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"summary_id" uuid NOT NULL,
	"quote" text NOT NULL,
	"start_offset" integer,
	"end_offset" integer,
	"verified" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "document_tags" ADD CONSTRAINT "document_tags_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_recipients" ADD CONSTRAINT "draft_recipients_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_recipients" ADD CONSTRAINT "draft_recipients_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_recipients" ADD CONSTRAINT "draft_recipients_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_revisions" ADD CONSTRAINT "draft_revisions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_revisions" ADD CONSTRAINT "draft_revisions_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_revisions" ADD CONSTRAINT "draft_revisions_edited_by_user_id_users_id_fk" FOREIGN KEY ("edited_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_summary_id_summaries_id_fk" FOREIGN KEY ("summary_id") REFERENCES "public"."summaries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raw_snapshots" ADD CONSTRAINT "raw_snapshots_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "summaries" ADD CONSTRAINT "summaries_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "summary_citations" ADD CONSTRAINT "summary_citations_summary_id_summaries_id_fk" FOREIGN KEY ("summary_id") REFERENCES "public"."summaries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_tags_audience_idx" ON "document_tags" USING btree ("audience","urgency");--> statement-breakpoint
CREATE INDEX "documents_source_published_idx" ON "documents" USING btree ("source_id","published_at");--> statement-breakpoint
CREATE INDEX "documents_lifecycle_idx" ON "documents" USING btree ("lifecycle","published_at");--> statement-breakpoint
CREATE INDEX "draft_recipients_org_draft_idx" ON "draft_recipients" USING btree ("org_id","draft_id");--> statement-breakpoint
CREATE INDEX "draft_revisions_org_idx" ON "draft_revisions" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "drafts_org_status_idx" ON "drafts" USING btree ("org_id","status","created_at");--> statement-breakpoint
CREATE INDEX "raw_snapshots_captured_idx" ON "raw_snapshots" USING btree ("captured_at");--> statement-breakpoint
CREATE INDEX "summaries_lifecycle_idx" ON "summaries" USING btree ("lifecycle","use_count");--> statement-breakpoint
CREATE INDEX "summary_citations_summary_idx" ON "summary_citations" USING btree ("summary_id");