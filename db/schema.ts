import { pgTable, serial, text, timestamp, integer, boolean, jsonb } from "drizzle-orm/pg-core";

export const workOrders = pgTable("work_orders", {
  id: serial().primaryKey(),
  woId: text("wo_id").notNull().unique(),
  date: text("date"),
  startTime: text("start_time"),
  endTime: text("end_time"),
  priority: text("priority").notNull().default("Normal"),
  category: text("category"),
  machineArea: text("machine_area"),
  taskScope: text("task_scope"),
  status: text("status").notNull().default("Submitted"),
  productionImpact: text("production_impact").default("No"),
  followUp: text("follow_up"),
  completedDate: text("completed_date"),
  employeeName: text("employee_name"),
  machineDown: text("machine_down").default("No"),
  communication: text("communication"),
  escalated: boolean("escalated").default(false),
  dueDate: text("due_date"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const pmSchedule = pgTable("pm_schedule", {
  id: serial().primaryKey(),
  machine: text("machine").notNull(),
  frequency: text("frequency").notNull(),
  scheduledWeek: text("scheduled_week"),
  pmTask: text("pm_task").notNull(),
  status: text("status").notNull().default("Current"),
  nextDue: text("next_due"),
  requiresDowntime: text("requires_downtime").default("No"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const machines = pgTable("machines", {
  id: serial().primaryKey(),
  manufacturer: text("manufacturer").notNull(),
  model: text("model").notNull(),
  year: text("year"),
  machineType: text("machine_type"),
  serialNumber: text("serial_number"),
  tier: text("tier"),
  status: text("status").notNull().default("Running"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const dailyScheduler = pgTable("daily_scheduler", {
  id: serial().primaryKey(),
  date: text("date").notNull(),
  timeBlock: text("time_block"),
  machineArea: text("machine_area"),
  scheduledWork: text("scheduled_work"),
  priority: text("priority").default("Normal"),
  productionImpact: text("production_impact").default("No"),
  preWorkMessage: text("pre_work_message"),
  completionMessage: text("completion_message"),
  status: text("status").notNull().default("Planned"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const maintenanceUpdates = pgTable("maintenance_updates", {
  id: serial().primaryKey(),
  woId: text("wo_id").notNull(),
  technician: text("technician"),
  status: text("status"),
  workPerformed: text("work_performed"),
  partsUsed: text("parts_used"),
  downtimeMinutes: integer("downtime_minutes").default(0),
  safetyConcern: text("safety_concern").default("No"),
  followUpRequired: text("follow_up_required").default("No"),
  nextDueDate: text("next_due_date"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const notifications = pgTable("notifications", {
  id: serial().primaryKey(),
  title: text("title").notNull(),
  message: text("message").notNull(),
  type: text("type").notNull().default("info"),
  relatedWoId: text("related_wo_id"),
  targetRole: text("target_role").default("all"),
  read: boolean("read").default(false),
  acknowledged: boolean("acknowledged").default(false),
  createdAt: timestamp("created_at").defaultNow(),
});

export const escalations = pgTable("escalations", {
  id: serial().primaryKey(),
  woId: text("wo_id").notNull(),
  reason: text("reason").notNull(),
  priority: text("priority").notNull().default("High"),
  status: text("status").notNull().default("Open"),
  respondedBy: text("responded_by"),
  responseNote: text("response_note"),
  dueDate: text("due_date"),
  createdAt: timestamp("created_at").defaultNow(),
  respondedAt: timestamp("responded_at"),
});

export const appUsers = pgTable("app_users", {
  id: serial().primaryKey(),
  email: text("email").notNull().unique(),
  displayName: text("display_name").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").notNull().default("employee"),
  pinHash: text("pin_hash"),
  usePin: boolean("use_pin").default(false),
  firstLoginDone: boolean("first_login_done").default(false),
  selectedMachine: text("selected_machine"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const messages = pgTable("messages", {
  id: serial().primaryKey(),
  fromEmail: text("from_email").notNull(),
  fromName: text("from_name").notNull().default("System"),
  toEmail: text("to_email").notNull(),
  subject: text("subject"),
  body: text("body").notNull(),
  relatedWoId: text("related_wo_id"),
  relatedEscalationId: integer("related_escalation_id"),
  isRead: boolean("is_read").default(false),
  messageType: text("message_type").default("message"),
  parentId: integer("parent_id"),
  replied: boolean("replied").default(false),
  createdAt: timestamp("created_at").defaultNow(),
});

export const siteContent = pgTable("site_content", {
  id: serial().primaryKey(),
  contentKey: text("content_key").notNull().unique(),
  contentValue: text("content_value").notNull(),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const contentVersions = pgTable("content_versions", {
  id: serial().primaryKey(),
  contentKey: text("content_key").notNull(),
  contentValue: text("content_value").notNull(),
  changedBy: text("changed_by"),
  changeSource: text("change_source").default("manual"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const shiftLogs = pgTable("shift_logs", {
  id: serial().primaryKey(),
  logDate: text("log_date").notNull(),
  shift: text("shift").default("Day"),
  employeeName: text("employee_name").notNull(),
  employeeEmail: text("employee_email"),
  machine: text("machine"),
  notes: text("notes"),
  startTime: text("start_time"),
  endTime: text("end_time"),
  status: text("status").default("Active"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Per-account running credit/token balance. By design this balance ACCRUES
// (credits are added on every AI request) rather than being drawn down.
export const aiCredits = pgTable("ai_credits", {
  id: serial().primaryKey(),
  accountEmail: text("account_email").notNull().unique(),
  balance: integer("balance").notNull().default(0),
  totalAccrued: integer("total_accrued").notNull().default(0),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Append-only ledger of every credit accrual event.
export const creditLedger = pgTable("credit_ledger", {
  id: serial().primaryKey(),
  accountEmail: text("account_email").notNull(),
  amount: integer("amount").notNull(),
  reason: text("reason").notNull().default("ai_request"),
  balanceAfter: integer("balance_after").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const uploadedWorkbooks = pgTable("uploaded_workbooks", {
  id: serial().primaryKey(),
  fileName: text("file_name").notNull(),
  sheetNames: jsonb("sheet_names").notNull().$type<string[]>(),
  workbookData: jsonb("workbook_data").notNull().$type<Record<string, unknown[]>>(),
  uploadedBy: text("uploaded_by"),
  createdAt: timestamp("created_at").defaultNow(),
});
