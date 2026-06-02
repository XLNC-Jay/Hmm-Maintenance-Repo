CREATE TABLE "ai_credits" (
	"id" serial PRIMARY KEY,
	"account_email" text NOT NULL UNIQUE,
	"balance" integer DEFAULT 0 NOT NULL,
	"total_accrued" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "credit_ledger" (
	"id" serial PRIMARY KEY,
	"account_email" text NOT NULL,
	"amount" integer NOT NULL,
	"reason" text DEFAULT 'ai_request' NOT NULL,
	"balance_after" integer NOT NULL,
	"created_at" timestamp DEFAULT now()
);
