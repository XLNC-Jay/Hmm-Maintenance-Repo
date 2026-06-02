-- HMM Maintenance Ops - Standalone PostgreSQL Schema
-- Run this against a fresh PostgreSQL database to set up all tables.

CREATE TABLE IF NOT EXISTS work_orders (
  id SERIAL PRIMARY KEY,
  wo_id TEXT NOT NULL UNIQUE,
  date TEXT,
  start_time TEXT,
  end_time TEXT,
  priority TEXT NOT NULL DEFAULT 'Normal',
  category TEXT,
  machine_area TEXT,
  task_scope TEXT,
  status TEXT NOT NULL DEFAULT 'Submitted',
  production_impact TEXT DEFAULT 'No',
  follow_up TEXT,
  completed_date TEXT,
  employee_name TEXT,
  machine_down TEXT DEFAULT 'No',
  communication TEXT,
  escalated BOOLEAN DEFAULT FALSE,
  due_date TEXT,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pm_schedule (
  id SERIAL PRIMARY KEY,
  machine TEXT NOT NULL,
  frequency TEXT NOT NULL,
  scheduled_week TEXT,
  pm_task TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Current',
  next_due TEXT,
  requires_downtime TEXT DEFAULT 'No',
  notes TEXT,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS machines (
  id SERIAL PRIMARY KEY,
  manufacturer TEXT NOT NULL,
  model TEXT NOT NULL,
  year TEXT,
  machine_type TEXT,
  serial_number TEXT,
  tier TEXT,
  status TEXT NOT NULL DEFAULT 'Running',
  notes TEXT,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS daily_scheduler (
  id SERIAL PRIMARY KEY,
  date TEXT NOT NULL,
  time_block TEXT,
  machine_area TEXT,
  scheduled_work TEXT,
  priority TEXT DEFAULT 'Normal',
  production_impact TEXT DEFAULT 'No',
  pre_work_message TEXT,
  completion_message TEXT,
  status TEXT NOT NULL DEFAULT 'Planned',
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS maintenance_updates (
  id SERIAL PRIMARY KEY,
  wo_id TEXT NOT NULL,
  technician TEXT,
  status TEXT,
  work_performed TEXT,
  parts_used TEXT,
  downtime_minutes INTEGER DEFAULT 0,
  safety_concern TEXT DEFAULT 'No',
  follow_up_required TEXT DEFAULT 'No',
  next_due_date TEXT,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'info',
  related_wo_id TEXT,
  target_role TEXT DEFAULT 'all',
  read BOOLEAN DEFAULT FALSE,
  acknowledged BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS escalations (
  id SERIAL PRIMARY KEY,
  wo_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'High',
  status TEXT NOT NULL DEFAULT 'Open',
  responded_by TEXT,
  response_note TEXT,
  due_date TEXT,
  created_at TIMESTAMP DEFAULT NOW(),
  responded_at TIMESTAMP
);

CREATE TABLE IF NOT EXISTS app_users (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'employee',
  pin_hash TEXT,
  use_pin BOOLEAN DEFAULT FALSE,
  first_login_done BOOLEAN DEFAULT FALSE,
  selected_machine TEXT,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS messages (
  id SERIAL PRIMARY KEY,
  from_email TEXT NOT NULL,
  from_name TEXT NOT NULL DEFAULT 'System',
  to_email TEXT NOT NULL,
  subject TEXT,
  body TEXT NOT NULL,
  related_wo_id TEXT,
  related_escalation_id INTEGER,
  is_read BOOLEAN DEFAULT FALSE,
  message_type TEXT DEFAULT 'message',
  parent_id INTEGER,
  replied BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS site_content (
  id SERIAL PRIMARY KEY,
  content_key TEXT NOT NULL UNIQUE,
  content_value TEXT NOT NULL,
  updated_by TEXT,
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS content_versions (
  id SERIAL PRIMARY KEY,
  content_key TEXT NOT NULL,
  content_value TEXT NOT NULL,
  changed_by TEXT,
  change_source TEXT DEFAULT 'manual',
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS shift_logs (
  id SERIAL PRIMARY KEY,
  log_date TEXT NOT NULL,
  shift TEXT DEFAULT 'Day',
  employee_name TEXT NOT NULL,
  employee_email TEXT,
  machine TEXT,
  notes TEXT,
  start_time TEXT,
  end_time TEXT,
  status TEXT DEFAULT 'Active',
  created_at TIMESTAMP DEFAULT NOW()
);
