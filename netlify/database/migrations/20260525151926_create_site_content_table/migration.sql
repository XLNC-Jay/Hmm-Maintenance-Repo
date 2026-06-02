CREATE TABLE "site_content" (
	"id" serial PRIMARY KEY,
	"content_key" text NOT NULL UNIQUE,
	"content_value" text NOT NULL,
	"updated_by" text,
	"updated_at" timestamp DEFAULT now()
);
