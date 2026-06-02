CREATE TABLE "daily_scheduler" (
	"id" serial PRIMARY KEY,
	"date" text NOT NULL,
	"time_block" text,
	"machine_area" text,
	"scheduled_work" text,
	"priority" text DEFAULT 'Normal',
	"production_impact" text DEFAULT 'No',
	"pre_work_message" text,
	"completion_message" text,
	"status" text DEFAULT 'Planned' NOT NULL,
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "escalations" (
	"id" serial PRIMARY KEY,
	"wo_id" text NOT NULL,
	"reason" text NOT NULL,
	"priority" text DEFAULT 'High' NOT NULL,
	"status" text DEFAULT 'Open' NOT NULL,
	"responded_by" text,
	"response_note" text,
	"created_at" timestamp DEFAULT now(),
	"responded_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "machines" (
	"id" serial PRIMARY KEY,
	"manufacturer" text NOT NULL,
	"model" text NOT NULL,
	"year" text,
	"machine_type" text,
	"serial_number" text,
	"tier" text,
	"status" text DEFAULT 'Running' NOT NULL,
	"notes" text,
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "maintenance_updates" (
	"id" serial PRIMARY KEY,
	"wo_id" text NOT NULL,
	"technician" text,
	"status" text,
	"work_performed" text,
	"parts_used" text,
	"downtime_minutes" integer DEFAULT 0,
	"safety_concern" text DEFAULT 'No',
	"follow_up_required" text DEFAULT 'No',
	"next_due_date" text,
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" serial PRIMARY KEY,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"type" text DEFAULT 'info' NOT NULL,
	"related_wo_id" text,
	"target_role" text DEFAULT 'all',
	"read" boolean DEFAULT false,
	"acknowledged" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "pm_schedule" (
	"id" serial PRIMARY KEY,
	"machine" text NOT NULL,
	"frequency" text NOT NULL,
	"scheduled_week" text,
	"pm_task" text NOT NULL,
	"status" text DEFAULT 'Current' NOT NULL,
	"next_due" text,
	"requires_downtime" text DEFAULT 'No',
	"notes" text,
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "work_orders" (
	"id" serial PRIMARY KEY,
	"wo_id" text NOT NULL UNIQUE,
	"date" text,
	"start_time" text,
	"end_time" text,
	"priority" text DEFAULT 'Normal' NOT NULL,
	"category" text,
	"machine_area" text,
	"task_scope" text,
	"status" text DEFAULT 'Submitted' NOT NULL,
	"production_impact" text DEFAULT 'No',
	"follow_up" text,
	"completed_date" text,
	"employee_name" text,
	"machine_down" text DEFAULT 'No',
	"communication" text,
	"escalated" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
