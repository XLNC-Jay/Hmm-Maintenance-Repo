CREATE TABLE IF NOT EXISTS "uploaded_workbooks" (
	"id" serial PRIMARY KEY,
	"file_name" text NOT NULL,
	"sheet_names" jsonb NOT NULL,
	"workbook_data" jsonb NOT NULL,
	"uploaded_by" text,
	"created_at" timestamp DEFAULT now()
);
