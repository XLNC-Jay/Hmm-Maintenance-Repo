CREATE TABLE "content_versions" (
	"id" serial PRIMARY KEY,
	"content_key" text NOT NULL,
	"content_value" text NOT NULL,
	"changed_by" text,
	"change_source" text DEFAULT 'manual',
	"created_at" timestamp DEFAULT now()
);
