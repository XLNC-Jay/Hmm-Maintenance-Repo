CREATE TABLE "app_users" (
	"id" serial PRIMARY KEY,
	"email" text NOT NULL UNIQUE,
	"display_name" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" text DEFAULT 'employee' NOT NULL,
	"pin_hash" text,
	"use_pin" boolean DEFAULT false,
	"first_login_done" boolean DEFAULT false,
	"selected_machine" text,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" serial PRIMARY KEY,
	"from_email" text NOT NULL,
	"from_name" text DEFAULT 'System' NOT NULL,
	"to_email" text NOT NULL,
	"subject" text,
	"body" text NOT NULL,
	"related_wo_id" text,
	"related_escalation_id" integer,
	"is_read" boolean DEFAULT false,
	"message_type" text DEFAULT 'message',
	"parent_id" integer,
	"replied" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "shift_logs" (
	"id" serial PRIMARY KEY,
	"log_date" text NOT NULL,
	"shift" text DEFAULT 'Day',
	"employee_name" text NOT NULL,
	"employee_email" text,
	"machine" text,
	"notes" text,
	"start_time" text,
	"end_time" text,
	"status" text DEFAULT 'Active',
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "escalations" ADD COLUMN "due_date" text;--> statement-breakpoint
ALTER TABLE "work_orders" ADD COLUMN "due_date" text;