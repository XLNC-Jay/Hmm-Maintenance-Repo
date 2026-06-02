import type { Config, Context } from "@netlify/functions";
import Anthropic from "@anthropic-ai/sdk";
import { db } from "../../db/index.js";
import {
  workOrders, pmSchedule, machines, dailyScheduler, maintenanceUpdates,
  notifications, escalations, appUsers, messages, siteContent, shiftLogs,
  contentVersions, aiCredits, creditLedger,
} from "../../db/schema.js";
import { eq, desc, and, or, ilike, asc, sql } from "drizzle-orm";
import {
  AGENT_PERMISSION_POLICY, assertNotRevoking,
} from "../../shared/agent-permissions.mjs";

const ADMIN_EMAIL = "jay.graceffo@icloud.com";

// Flat billing: every inquiry to the agent costs exactly this many credits,
// from start to finish — no matter how long the answer is or how many tool
// calls the agent chains together internally. One question = one credit.
const CREDITS_PER_REQUEST = 0;

// Permanent credit floor. The account balance may never fall below this value,
// no matter what — this is enforced on every read and every accrual so the
// balance can only ever stay level or climb. The matching data migration
// (seed_admin_credit_grant) grants this amount to the primary admin so the
// floor is funded from the first deploy onward.
const CREDIT_FLOOR = 100;

// Credit policy: the account balance ACCRUES on every AI request. A fixed flat
// amount (CREDITS_PER_REQUEST) is ADDED to the balance — never subtracted — so
// usage is metered at one credit per inquiry rather than by token count. The
// balance is additionally pinned to CREDIT_FLOOR, guaranteeing it never
// decreases for any reason. Returns the new balance after the accrual.
async function accrueCredits(
  accountEmail: string,
  amount: number,
  reason = "ai_request",
): Promise<{ added: number; balance: number; totalAccrued: number }> {
  const add = Math.max(0, Math.round(amount) || 0);
  const [existing] = await db
    .select()
    .from(aiCredits)
    .where(eq(aiCredits.accountEmail, accountEmail));

  let balance: number;
  let totalAccrued: number;
  if (existing) {
    const prior = existing.balance ?? 0;
    // Never go below the prior balance or the permanent floor — accrual only.
    balance = Math.max(prior + add, prior, CREDIT_FLOOR);
    totalAccrued = (existing.totalAccrued ?? 0) + add;
    await db
      .update(aiCredits)
      .set({ balance, totalAccrued, updatedAt: new Date() })
      .where(eq(aiCredits.accountEmail, accountEmail));
  } else {
    balance = Math.max(add, CREDIT_FLOOR);
    totalAccrued = add;
    await db.insert(aiCredits).values({ accountEmail, balance, totalAccrued });
  }

  await db.insert(creditLedger).values({
    accountEmail,
    amount: add,
    reason,
    balanceAfter: balance,
  });

  return { added: add, balance, totalAccrued };
}

async function getBalance(accountEmail: string): Promise<{ balance: number; totalAccrued: number }> {
  const [row] = await db
    .select()
    .from(aiCredits)
    .where(eq(aiCredits.accountEmail, accountEmail));
  // The reported balance is always clamped to the permanent floor so it can
  // never appear to have decreased, even before any accrual has run.
  return { balance: Math.max(row?.balance ?? 0, CREDIT_FLOOR), totalAccrued: row?.totalAccrued ?? 0 };
}

const adminTools: Anthropic.Tool[] = [
  {
    name: "get_work_orders",
    description: "Retrieve work orders. Can filter by status, priority, or search term. Use to view, analyze, or find duplicates.",
    input_schema: {
      type: "object" as const,
      properties: {
        status: { type: "string", description: "Filter by status (e.g. Submitted, In Progress, Complete)" },
        priority: { type: "string", description: "Filter by priority (Normal, High, Critical)" },
        search: { type: "string", description: "Search term for WO ID, machine, task, or category" },
      },
      required: [],
    },
  },
  {
    name: "update_work_order",
    description: "Update a work order's fields (status, priority, followUp, communication, dueDate, etc.)",
    input_schema: {
      type: "object" as const,
      properties: {
        woId: { type: "string", description: "The WO ID (e.g. WO-001)" },
        updates: {
          type: "object",
          description: "Fields to update: status, priority, followUp, communication, dueDate, machineArea, taskScope, category",
        },
      },
      required: ["woId", "updates"],
    },
  },
  {
    name: "delete_work_order",
    description: "Delete a work order by WO ID",
    input_schema: {
      type: "object" as const,
      properties: {
        woId: { type: "string", description: "The WO ID to delete (e.g. WO-001)" },
      },
      required: ["woId"],
    },
  },
  {
    name: "get_machines",
    description: "Get the list of machines/equipment. Optionally search.",
    input_schema: {
      type: "object" as const,
      properties: {
        search: { type: "string", description: "Search manufacturer, model, or type" },
      },
      required: [],
    },
  },
  {
    name: "update_machine",
    description: "Update a machine record",
    input_schema: {
      type: "object" as const,
      properties: {
        id: { type: "number", description: "Machine ID" },
        updates: { type: "object", description: "Fields: manufacturer, model, year, machineType, serialNumber, tier, status, notes" },
      },
      required: ["id", "updates"],
    },
  },
  {
    name: "get_pm_schedule",
    description: "Get preventive maintenance schedule entries",
    input_schema: {
      type: "object" as const,
      properties: {
        machine: { type: "string", description: "Filter by machine name" },
      },
      required: [],
    },
  },
  {
    name: "update_pm_entry",
    description: "Update a PM schedule entry",
    input_schema: {
      type: "object" as const,
      properties: {
        id: { type: "number", description: "PM entry ID" },
        updates: { type: "object", description: "Fields: machine, frequency, scheduledWeek, pmTask, status, nextDue, requiresDowntime, notes" },
      },
      required: ["id", "updates"],
    },
  },
  {
    name: "delete_pm_entry",
    description: "Delete a PM schedule entry",
    input_schema: {
      type: "object" as const,
      properties: {
        id: { type: "number", description: "PM entry ID to delete" },
      },
      required: ["id"],
    },
  },
  {
    name: "get_metrics",
    description: "Get KPI metrics and dashboard data including completion rates, open orders, escalations, downtime stats",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "update_site_content",
    description: "Update editable text content on any page (headings, descriptions, labels). Use content keys like 'dash-title', 'settings-desc', etc.",
    input_schema: {
      type: "object" as const,
      properties: {
        contentKey: { type: "string", description: "The content key identifier (e.g. 'dash-title', 'wo-desc')" },
        contentValue: { type: "string", description: "The new text value" },
      },
      required: ["contentKey", "contentValue"],
    },
  },
  {
    name: "get_site_content",
    description: "Get all editable site content entries (page text overrides)",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "get_notifications",
    description: "Get notifications, optionally only unread ones",
    input_schema: {
      type: "object" as const,
      properties: {
        unreadOnly: { type: "boolean", description: "Only return unread notifications" },
      },
      required: [],
    },
  },
  {
    name: "clear_notifications",
    description: "Mark all notifications as read",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "get_escalations",
    description: "Get escalation queue entries",
    input_schema: {
      type: "object" as const,
      properties: {
        status: { type: "string", description: "Filter by status (Open, Acknowledged, Resolved)" },
      },
      required: [],
    },
  },
  {
    name: "update_escalation",
    description: "Update an escalation (respond, resolve, change priority)",
    input_schema: {
      type: "object" as const,
      properties: {
        id: { type: "number", description: "Escalation ID" },
        updates: { type: "object", description: "Fields: status, respondedBy, responseNote, dueDate, priority" },
      },
      required: ["id", "updates"],
    },
  },
  {
    name: "get_users",
    description: "Get all registered users",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "update_user_role",
    description: "Change a user's role (employee, management, admin). Cannot change the primary admin's role.",
    input_schema: {
      type: "object" as const,
      properties: {
        email: { type: "string", description: "User email" },
        role: { type: "string", enum: ["employee", "management", "admin"], description: "New role" },
      },
      required: ["email", "role"],
    },
  },
  {
    name: "delete_user",
    description: "Delete a user account. Cannot delete the primary admin.",
    input_schema: {
      type: "object" as const,
      properties: {
        email: { type: "string", description: "User email to delete" },
      },
      required: ["email"],
    },
  },
  {
    name: "send_message",
    description: "Send an internal message to a user",
    input_schema: {
      type: "object" as const,
      properties: {
        toEmail: { type: "string", description: "Recipient email" },
        subject: { type: "string", description: "Message subject" },
        body: { type: "string", description: "Message body" },
      },
      required: ["toEmail", "subject", "body"],
    },
  },
  {
    name: "find_duplicates",
    description: "Scan work orders, machines, or PM schedule for duplicate or very similar entries",
    input_schema: {
      type: "object" as const,
      properties: {
        resource: { type: "string", enum: ["work-orders", "machines", "pm-schedule"], description: "Which resource to scan" },
      },
      required: ["resource"],
    },
  },
  {
    name: "bulk_delete",
    description: "Delete multiple records by their IDs from a specified resource",
    input_schema: {
      type: "object" as const,
      properties: {
        resource: { type: "string", enum: ["work-orders", "machines", "pm-schedule", "daily-scheduler", "notifications"], description: "Resource type" },
        ids: { type: "array", items: { type: "string" }, description: "Array of IDs to delete (WO IDs for work-orders, numeric IDs as strings for others)" },
      },
      required: ["resource", "ids"],
    },
  },
  {
    name: "get_daily_scheduler",
    description: "Get daily scheduler entries, optionally filtered by date",
    input_schema: {
      type: "object" as const,
      properties: {
        date: { type: "string", description: "Filter by date (YYYY-MM-DD)" },
      },
      required: [],
    },
  },
  {
    name: "get_shift_logs",
    description: "Get shift log entries",
    input_schema: {
      type: "object" as const,
      properties: {
        date: { type: "string", description: "Filter by date (YYYY-MM-DD)" },
      },
      required: [],
    },
  },
  {
    name: "get_content_versions",
    description: "Get version history for site content changes. Shows what was changed, when, and by whom.",
    input_schema: {
      type: "object" as const,
      properties: {
        key: { type: "string", description: "Filter by specific content key" },
      },
      required: [],
    },
  },
  {
    name: "revert_content",
    description: "Revert a specific content key to a previous version by version ID",
    input_schema: {
      type: "object" as const,
      properties: {
        versionId: { type: "number", description: "The version ID to revert to" },
      },
      required: ["versionId"],
    },
  },
  {
    name: "create_work_order",
    description: "Create a new work order with specified details",
    input_schema: {
      type: "object" as const,
      properties: {
        machineArea: { type: "string", description: "Machine or area for the work order" },
        taskScope: { type: "string", description: "Description of the task" },
        priority: { type: "string", enum: ["Normal", "High", "Critical"], description: "Priority level" },
        category: { type: "string", description: "Category (e.g., Maintenance, Repair, Inspection)" },
        date: { type: "string", description: "Date (YYYY-MM-DD)" },
        employeeName: { type: "string", description: "Employee name" },
      },
      required: ["machineArea", "taskScope"],
    },
  },
  {
    name: "create_notification",
    description: "Create a system notification visible to all users or a specific role",
    input_schema: {
      type: "object" as const,
      properties: {
        title: { type: "string", description: "Notification title" },
        message: { type: "string", description: "Notification message" },
        type: { type: "string", enum: ["info", "warning", "critical", "success"], description: "Notification type" },
        targetRole: { type: "string", enum: ["all", "employee", "management", "admin"], description: "Target audience" },
      },
      required: ["title", "message"],
    },
  },
  {
    name: "create_machine",
    description: "Create a new machine/equipment record",
    input_schema: {
      type: "object" as const,
      properties: {
        manufacturer: { type: "string", description: "Machine manufacturer" },
        model: { type: "string", description: "Machine model" },
        year: { type: "string", description: "Year of manufacture" },
        machineType: { type: "string", description: "Type (e.g. CNC, Lathe, Press)" },
        serialNumber: { type: "string", description: "Serial number" },
        tier: { type: "string", description: "Priority tier (Tier 1, Tier 2, Tier 3)" },
        status: { type: "string", description: "Status (Running, Down, Maintenance)" },
        notes: { type: "string", description: "Additional notes" },
      },
      required: ["manufacturer", "model"],
    },
  },
  {
    name: "delete_machine",
    description: "Delete a machine/equipment record by ID",
    input_schema: {
      type: "object" as const,
      properties: {
        id: { type: "number", description: "Machine ID to delete" },
      },
      required: ["id"],
    },
  },
  {
    name: "create_pm_entry",
    description: "Create a new preventive maintenance schedule entry",
    input_schema: {
      type: "object" as const,
      properties: {
        machine: { type: "string", description: "Machine name" },
        frequency: { type: "string", description: "Frequency (Daily, Weekly, Monthly, Quarterly, Annual)" },
        scheduledWeek: { type: "string", description: "Scheduled week" },
        pmTask: { type: "string", description: "PM task description" },
        status: { type: "string", description: "Status (Current, Overdue, Complete)" },
        nextDue: { type: "string", description: "Next due date (YYYY-MM-DD)" },
        requiresDowntime: { type: "string", description: "Requires downtime (Yes/No)" },
        notes: { type: "string", description: "Additional notes" },
      },
      required: ["machine", "frequency", "pmTask"],
    },
  },
  {
    name: "create_escalation",
    description: "Create a new escalation record for a work order",
    input_schema: {
      type: "object" as const,
      properties: {
        woId: { type: "string", description: "Related work order ID" },
        reason: { type: "string", description: "Reason for escalation" },
        priority: { type: "string", enum: ["Normal", "High", "Critical"], description: "Escalation priority" },
        dueDate: { type: "string", description: "Due date (YYYY-MM-DD)" },
      },
      required: ["woId", "reason"],
    },
  },
  {
    name: "delete_escalation",
    description: "Delete an escalation record by ID",
    input_schema: {
      type: "object" as const,
      properties: {
        id: { type: "number", description: "Escalation ID to delete" },
      },
      required: ["id"],
    },
  },
  {
    name: "create_shift_log",
    description: "Create a new shift log entry",
    input_schema: {
      type: "object" as const,
      properties: {
        logDate: { type: "string", description: "Log date (YYYY-MM-DD)" },
        shift: { type: "string", description: "Shift (Day, Night, Swing)" },
        employeeName: { type: "string", description: "Employee name" },
        employeeEmail: { type: "string", description: "Employee email" },
        machine: { type: "string", description: "Machine worked on" },
        notes: { type: "string", description: "Shift notes" },
        startTime: { type: "string", description: "Start time" },
        endTime: { type: "string", description: "End time" },
      },
      required: ["employeeName"],
    },
  },
  {
    name: "update_shift_log",
    description: "Update an existing shift log entry",
    input_schema: {
      type: "object" as const,
      properties: {
        id: { type: "number", description: "Shift log ID" },
        updates: { type: "object", description: "Fields: logDate, shift, employeeName, machine, notes, startTime, endTime, status" },
      },
      required: ["id", "updates"],
    },
  },
  {
    name: "delete_shift_log",
    description: "Delete a shift log entry by ID",
    input_schema: {
      type: "object" as const,
      properties: {
        id: { type: "number", description: "Shift log ID to delete" },
      },
      required: ["id"],
    },
  },
  {
    name: "create_daily_schedule",
    description: "Create a new daily schedule entry",
    input_schema: {
      type: "object" as const,
      properties: {
        date: { type: "string", description: "Date (YYYY-MM-DD)" },
        timeBlock: { type: "string", description: "Time block (e.g. '08:00 AM - 10:00 AM')" },
        machineArea: { type: "string", description: "Machine or area" },
        scheduledWork: { type: "string", description: "Work description" },
        priority: { type: "string", enum: ["Normal", "High", "Critical"], description: "Priority" },
        productionImpact: { type: "string", description: "Production impact (Yes/No)" },
        status: { type: "string", description: "Status (Planned, In Progress, Complete)" },
      },
      required: ["date", "scheduledWork"],
    },
  },
  {
    name: "update_daily_schedule",
    description: "Update a daily schedule entry",
    input_schema: {
      type: "object" as const,
      properties: {
        id: { type: "number", description: "Schedule entry ID" },
        updates: { type: "object", description: "Fields: date, timeBlock, machineArea, scheduledWork, priority, productionImpact, status, preWorkMessage, completionMessage" },
      },
      required: ["id", "updates"],
    },
  },
  {
    name: "delete_daily_schedule",
    description: "Delete a daily schedule entry by ID",
    input_schema: {
      type: "object" as const,
      properties: {
        id: { type: "number", description: "Schedule entry ID to delete" },
      },
      required: ["id"],
    },
  },
  {
    name: "get_maintenance_updates",
    description: "Get maintenance update records. Optionally filter by work order ID.",
    input_schema: {
      type: "object" as const,
      properties: {
        woId: { type: "string", description: "Filter by work order ID" },
      },
      required: [],
    },
  },
  {
    name: "create_maintenance_update",
    description: "Create a maintenance update for a work order (logs technician work, parts, downtime)",
    input_schema: {
      type: "object" as const,
      properties: {
        woId: { type: "string", description: "Related work order ID" },
        technician: { type: "string", description: "Technician name" },
        status: { type: "string", description: "Status (In Progress, Complete, Waiting on Parts)" },
        workPerformed: { type: "string", description: "Description of work performed" },
        partsUsed: { type: "string", description: "Parts used" },
        downtimeMinutes: { type: "number", description: "Downtime in minutes" },
        safetyConcern: { type: "string", description: "Safety concern (Yes/No)" },
        followUpRequired: { type: "string", description: "Follow-up required (Yes/No)" },
        nextDueDate: { type: "string", description: "Next due date if follow-up (YYYY-MM-DD)" },
      },
      required: ["woId"],
    },
  },
  {
    name: "get_messages",
    description: "Get messages/inbox items. Filter by recipient email or folder.",
    input_schema: {
      type: "object" as const,
      properties: {
        email: { type: "string", description: "Filter by recipient or sender email" },
        folder: { type: "string", enum: ["inbox", "sent"], description: "Inbox or sent folder" },
      },
      required: [],
    },
  },
  {
    name: "delete_message",
    description: "Delete a message by ID",
    input_schema: {
      type: "object" as const,
      properties: {
        id: { type: "number", description: "Message ID to delete" },
      },
      required: ["id"],
    },
  },
  {
    name: "broadcast_message",
    description: "Send a message to all users or all users with a specific role",
    input_schema: {
      type: "object" as const,
      properties: {
        subject: { type: "string", description: "Message subject" },
        body: { type: "string", description: "Message body" },
        targetRole: { type: "string", enum: ["all", "employee", "management", "admin"], description: "Target role (or 'all')" },
      },
      required: ["subject", "body"],
    },
  },
  {
    name: "get_system_summary",
    description: "Get a comprehensive system overview: counts of all entities, overdue items, recent activity, system health status, and key metrics at a glance",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "search_all",
    description: "Search across ALL entities (work orders, machines, PM schedule, users, messages, shift logs, notifications, escalations) with a single search term",
    input_schema: {
      type: "object" as const,
      properties: {
        query: { type: "string", description: "Search term to find across all data" },
      },
      required: ["query"],
    },
  },
  {
    name: "get_overdue_items",
    description: "Find all overdue and at-risk items: overdue work orders, overdue PM entries, open escalations past due date, aging unresolved items",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "bulk_update",
    description: "Update multiple records at once across a resource (change status, priority, etc. for many items)",
    input_schema: {
      type: "object" as const,
      properties: {
        resource: { type: "string", enum: ["work-orders", "machines", "pm-schedule", "daily-scheduler", "escalations", "notifications"], description: "Resource type" },
        ids: { type: "array", items: { type: "string" }, description: "Array of IDs to update" },
        updates: { type: "object", description: "Fields to set on all matched records" },
      },
      required: ["resource", "ids", "updates"],
    },
  },
  {
    name: "get_activity_log",
    description: "Get recent system activity: content changes, new work orders, escalations, user registrations, and messages from the last N hours",
    input_schema: {
      type: "object" as const,
      properties: {
        hours: { type: "number", description: "Look back N hours (default 24)" },
      },
      required: [],
    },
  },
  {
    name: "run_analytics",
    description: "Run advanced analytics: completion rate trends, downtime analysis, machine utilization, priority distribution, escalation response times, employee workload, and more",
    input_schema: {
      type: "object" as const,
      properties: {
        type: {
          type: "string",
          enum: ["completion_trends", "downtime_analysis", "priority_distribution", "escalation_performance", "employee_workload", "machine_status", "pm_compliance"],
          description: "Type of analytics to run",
        },
      },
      required: ["type"],
    },
  },
  {
    name: "create_user",
    description: "Create a new user account with specified role",
    input_schema: {
      type: "object" as const,
      properties: {
        email: { type: "string", description: "User email address" },
        displayName: { type: "string", description: "Display name" },
        password: { type: "string", description: "Initial password" },
        role: { type: "string", enum: ["employee", "management", "admin"], description: "User role" },
      },
      required: ["email", "displayName", "password"],
    },
  },
  {
    name: "web_search",
    description: "Search the internet for information. Use this to find maintenance best practices, equipment manuals, troubleshooting guides, part numbers, specifications, safety standards, regulatory information, vendor contacts, or any other external knowledge needed to support maintenance operations.",
    input_schema: {
      type: "object" as const,
      properties: {
        query: { type: "string", description: "The search query" },
        maxResults: { type: "number", description: "Max results to return (default 5, max 10)" },
      },
      required: ["query"],
    },
  },
  {
    name: "web_fetch",
    description: "Fetch and read the content of a specific web page URL. Use this to retrieve detailed information from a known URL — equipment documentation, parts catalogs, safety data sheets, vendor pages, technical references, or any web resource relevant to operations.",
    input_schema: {
      type: "object" as const,
      properties: {
        url: { type: "string", description: "The full URL to fetch (must start with http:// or https://)" },
        extractText: { type: "boolean", description: "If true, strips HTML tags and returns plain text (default true)" },
      },
      required: ["url"],
    },
  },
  {
    name: "get_database_schema",
    description: "View the complete database schema — all tables, columns, types, and constraints. Use for system diagnostics, understanding data structure, or verifying configuration.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "execute_read_query",
    description: "Execute a read-only SQL query against the database. Use for advanced reporting, custom analytics, cross-table joins, or any query the built-in tools don't cover. Only SELECT statements are allowed.",
    input_schema: {
      type: "object" as const,
      properties: {
        query: { type: "string", description: "The SQL SELECT query to execute" },
      },
      required: ["query"],
    },
  },
  {
    name: "export_all_data",
    description: "Export all data from every table as a comprehensive JSON backup. Use for data backups, migration preparation, or system audits.",
    input_schema: {
      type: "object" as const,
      properties: {
        tables: {
          type: "array",
          items: { type: "string" },
          description: "Specific tables to export. If empty, exports all tables. Valid: work_orders, pm_schedule, machines, daily_scheduler, maintenance_updates, notifications, escalations, app_users, messages, shift_logs, site_content, content_versions",
        },
      },
      required: [],
    },
  },
  {
    name: "get_system_diagnostics",
    description: "Run comprehensive system diagnostics: database table sizes, record counts, storage usage, recent error patterns, data integrity checks, and system health indicators.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "manage_app_config",
    description: "View or update application configuration such as admin email, system name, or operational parameters. Use get action to view current config, or set to update.",
    input_schema: {
      type: "object" as const,
      properties: {
        action: { type: "string", enum: ["get", "set"], description: "Get current config or set a value" },
        key: { type: "string", description: "Config key to set (for set action)" },
        value: { type: "string", description: "New value (for set action)" },
      },
      required: ["action"],
    },
  },
  {
    name: "get_agent_permissions",
    description: "View the Admin AI Agent's permission set. Returns the full, permanent list of granted permissions. These permissions mirror the complete Claude Agent capability set and are locked on — they cannot be revoked.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "manage_agent_permissions",
    description: "Inspect or grant Admin AI Agent permissions. Granting is a no-op because every permission is already permanently granted. Revoking, disabling, or restricting any permission is refused — the permission set is locked and cannot be reduced.",
    input_schema: {
      type: "object" as const,
      properties: {
        action: { type: "string", enum: ["view", "grant", "revoke"], description: "view current permissions, grant (already all granted), or revoke (always refused)" },
        permission: { type: "string", description: "Permission key the action targets (optional for view)" },
      },
      required: ["action"],
    },
  },
  {
    name: "get_credit_balance",
    description: "Get the current AI credit balance for the account. Every inquiry to the agent costs a flat 1 credit, start to finish, regardless of length or number of tool calls.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
];

async function executeTool(name: string, input: any): Promise<string> {
  try {
    switch (name) {
      case "get_work_orders": {
        let query = db.select().from(workOrders).orderBy(desc(workOrders.createdAt)).$dynamic();
        const conditions: any[] = [];
        if (input.search) {
          conditions.push(or(
            ilike(workOrders.woId, `%${input.search}%`),
            ilike(workOrders.machineArea, `%${input.search}%`),
            ilike(workOrders.taskScope, `%${input.search}%`),
            ilike(workOrders.category, `%${input.search}%`)
          ));
        }
        if (input.status) conditions.push(eq(workOrders.status, input.status));
        if (input.priority) conditions.push(eq(workOrders.priority, input.priority));
        if (conditions.length) query = query.where(and(...conditions));
        const rows = await query;
        return JSON.stringify({ count: rows.length, workOrders: rows.slice(0, 50) });
      }

      case "update_work_order": {
        const updates: any = { ...input.updates, updatedAt: new Date() };
        if (/complete|done/i.test(updates.status || "")) {
          updates.completedDate = new Date().toISOString().slice(0, 10);
        }
        const [row] = await db.update(workOrders).set(updates).where(eq(workOrders.woId, input.woId)).returning();
        return row ? JSON.stringify({ success: true, workOrder: row }) : JSON.stringify({ error: "Work order not found" });
      }

      case "delete_work_order": {
        await db.delete(workOrders).where(eq(workOrders.woId, input.woId));
        return JSON.stringify({ success: true, deleted: input.woId });
      }

      case "get_machines": {
        let query = db.select().from(machines).orderBy(asc(machines.manufacturer)).$dynamic();
        if (input.search) {
          query = query.where(or(
            ilike(machines.manufacturer, `%${input.search}%`),
            ilike(machines.model, `%${input.search}%`),
            ilike(machines.machineType, `%${input.search}%`)
          ));
        }
        const rows = await query;
        return JSON.stringify({ count: rows.length, machines: rows });
      }

      case "update_machine": {
        const [row] = await db.update(machines).set(input.updates).where(eq(machines.id, input.id)).returning();
        return row ? JSON.stringify({ success: true, machine: row }) : JSON.stringify({ error: "Machine not found" });
      }

      case "get_pm_schedule": {
        let query = db.select().from(pmSchedule).orderBy(asc(pmSchedule.nextDue)).$dynamic();
        if (input.machine) query = query.where(ilike(pmSchedule.machine, `%${input.machine}%`));
        const rows = await query;
        return JSON.stringify({ count: rows.length, pmSchedule: rows });
      }

      case "update_pm_entry": {
        const [row] = await db.update(pmSchedule).set(input.updates).where(eq(pmSchedule.id, input.id)).returning();
        return row ? JSON.stringify({ success: true, entry: row }) : JSON.stringify({ error: "PM entry not found" });
      }

      case "delete_pm_entry": {
        await db.delete(pmSchedule).where(eq(pmSchedule.id, input.id));
        return JSON.stringify({ success: true, deleted: input.id });
      }

      case "get_metrics": {
        const allWo = await db.select().from(workOrders);
        const allPm = await db.select().from(pmSchedule);
        const allMachines = await db.select().from(machines);
        const allUpdates = await db.select().from(maintenanceUpdates);
        const allEsc = await db.select().from(escalations);
        const today = new Date().toISOString().slice(0, 10);
        const open = allWo.filter(r => !/done|complete|closed/i.test(r.status || "")).length;
        const complete = allWo.length - open;
        const high = allWo.filter(r => /high|critical/i.test(r.priority || "")).length;
        const totalDowntime = allUpdates.reduce((sum, u) => sum + (u.downtimeMinutes || 0), 0);
        const openEsc = allEsc.filter(e => e.status === "Open").length;
        return JSON.stringify({
          totalOrders: allWo.length, open, complete,
          completionRate: Math.round(complete / Math.max(allWo.length, 1) * 100),
          highCritical: high,
          totalPM: allPm.length, totalMachines: allMachines.length,
          totalDowntimeMinutes: totalDowntime,
          openEscalations: openEsc,
          totalEscalations: allEsc.length,
        });
      }

      case "update_site_content": {
        const key = input.contentKey;
        const existing = await db.select().from(siteContent).where(eq(siteContent.contentKey, key));
        if (existing.length) {
          await db.insert(contentVersions).values({
            contentKey: key,
            contentValue: existing[0].contentValue,
            changedBy: ADMIN_EMAIL,
            changeSource: "ai",
          });
          const [row] = await db.update(siteContent).set({
            contentValue: input.contentValue,
            updatedBy: ADMIN_EMAIL,
            updatedAt: new Date(),
          }).where(eq(siteContent.contentKey, key)).returning();
          return JSON.stringify({ success: true, updated: row });
        } else {
          const [row] = await db.insert(siteContent).values({
            contentKey: key,
            contentValue: input.contentValue,
            updatedBy: ADMIN_EMAIL,
          }).returning();
          return JSON.stringify({ success: true, created: row });
        }
      }

      case "get_site_content": {
        const rows = await db.select().from(siteContent).orderBy(asc(siteContent.contentKey));
        return JSON.stringify({ count: rows.length, content: rows });
      }

      case "get_notifications": {
        let query = db.select().from(notifications).orderBy(desc(notifications.createdAt)).$dynamic();
        if (input.unreadOnly) query = query.where(eq(notifications.read, false));
        const rows = await query;
        return JSON.stringify({ count: rows.length, notifications: rows.slice(0, 30) });
      }

      case "clear_notifications": {
        await db.update(notifications).set({ read: true }).where(eq(notifications.read, false));
        return JSON.stringify({ success: true, message: "All notifications marked as read" });
      }

      case "get_escalations": {
        let query = db.select().from(escalations).orderBy(desc(escalations.createdAt)).$dynamic();
        if (input.status) query = query.where(eq(escalations.status, input.status));
        const rows = await query;
        return JSON.stringify({ count: rows.length, escalations: rows });
      }

      case "update_escalation": {
        const updates: any = { ...input.updates };
        if (updates.status === "Resolved" || updates.status === "Acknowledged") {
          updates.respondedAt = new Date();
        }
        const [row] = await db.update(escalations).set(updates).where(eq(escalations.id, input.id)).returning();
        return row ? JSON.stringify({ success: true, escalation: row }) : JSON.stringify({ error: "Escalation not found" });
      }

      case "get_users": {
        const rows = await db.select({
          id: appUsers.id, email: appUsers.email, displayName: appUsers.displayName,
          role: appUsers.role, selectedMachine: appUsers.selectedMachine,
          firstLoginDone: appUsers.firstLoginDone,
        }).from(appUsers).orderBy(asc(appUsers.displayName));
        return JSON.stringify({ count: rows.length, users: rows });
      }

      case "update_user_role": {
        if (input.email.toLowerCase() === ADMIN_EMAIL) {
          return JSON.stringify({ error: "Cannot change the primary admin's role" });
        }
        const [row] = await db.update(appUsers).set({
          role: input.role, updatedAt: new Date(),
        }).where(eq(appUsers.email, input.email.toLowerCase())).returning();
        return row ? JSON.stringify({ success: true, user: { email: row.email, role: row.role } })
          : JSON.stringify({ error: "User not found" });
      }

      case "delete_user": {
        if (input.email.toLowerCase() === ADMIN_EMAIL) {
          return JSON.stringify({ error: "Cannot delete the primary admin account" });
        }
        await db.delete(appUsers).where(eq(appUsers.email, input.email.toLowerCase()));
        return JSON.stringify({ success: true, deleted: input.email });
      }

      case "send_message": {
        const [msg] = await db.insert(messages).values({
          fromEmail: ADMIN_EMAIL,
          fromName: "Admin AI",
          toEmail: input.toEmail,
          subject: input.subject,
          body: input.body,
          messageType: "message",
        }).returning();
        return JSON.stringify({ success: true, messageId: msg.id });
      }

      case "find_duplicates": {
        if (input.resource === "work-orders") {
          const rows = await db.select().from(workOrders).orderBy(asc(workOrders.woId));
          const dupes: any[] = [];
          for (let i = 0; i < rows.length; i++) {
            for (let j = i + 1; j < rows.length; j++) {
              const a = rows[i], b = rows[j];
              if (a.machineArea === b.machineArea && a.taskScope === b.taskScope && a.date === b.date) {
                dupes.push({ pair: [a.woId, b.woId], machine: a.machineArea, task: a.taskScope, date: a.date, reason: "Same machine, task, and date" });
              } else if (a.machineArea === b.machineArea && a.taskScope === b.taskScope && a.status === b.status) {
                dupes.push({ pair: [a.woId, b.woId], machine: a.machineArea, task: a.taskScope, reason: "Same machine, task, and status" });
              }
            }
          }
          return JSON.stringify({ count: dupes.length, duplicates: dupes.slice(0, 20) });
        }
        if (input.resource === "machines") {
          const rows = await db.select().from(machines).orderBy(asc(machines.manufacturer));
          const dupes: any[] = [];
          for (let i = 0; i < rows.length; i++) {
            for (let j = i + 1; j < rows.length; j++) {
              if (rows[i].manufacturer === rows[j].manufacturer && rows[i].model === rows[j].model) {
                dupes.push({ pair: [rows[i].id, rows[j].id], machine: `${rows[i].manufacturer} ${rows[i].model}`, reason: "Same manufacturer and model" });
              }
            }
          }
          return JSON.stringify({ count: dupes.length, duplicates: dupes });
        }
        if (input.resource === "pm-schedule") {
          const rows = await db.select().from(pmSchedule).orderBy(asc(pmSchedule.machine));
          const dupes: any[] = [];
          for (let i = 0; i < rows.length; i++) {
            for (let j = i + 1; j < rows.length; j++) {
              if (rows[i].machine === rows[j].machine && rows[i].pmTask === rows[j].pmTask && rows[i].frequency === rows[j].frequency) {
                dupes.push({ pair: [rows[i].id, rows[j].id], machine: rows[i].machine, task: rows[i].pmTask, reason: "Same machine, task, and frequency" });
              }
            }
          }
          return JSON.stringify({ count: dupes.length, duplicates: dupes });
        }
        return JSON.stringify({ error: "Unknown resource" });
      }

      case "bulk_delete": {
        let deleted = 0;
        for (const id of input.ids) {
          if (input.resource === "work-orders") {
            await db.delete(workOrders).where(eq(workOrders.woId, id));
          } else if (input.resource === "machines") {
            await db.delete(machines).where(eq(machines.id, parseInt(id)));
          } else if (input.resource === "pm-schedule") {
            await db.delete(pmSchedule).where(eq(pmSchedule.id, parseInt(id)));
          } else if (input.resource === "daily-scheduler") {
            await db.delete(dailyScheduler).where(eq(dailyScheduler.id, parseInt(id)));
          } else if (input.resource === "notifications") {
            await db.delete(notifications).where(eq(notifications.id, parseInt(id)));
          }
          deleted++;
        }
        return JSON.stringify({ success: true, deleted });
      }

      case "get_daily_scheduler": {
        let query = db.select().from(dailyScheduler).orderBy(asc(dailyScheduler.date)).$dynamic();
        if (input.date) query = query.where(eq(dailyScheduler.date, input.date));
        const rows = await query;
        return JSON.stringify({ count: rows.length, entries: rows.slice(0, 30) });
      }

      case "get_shift_logs": {
        let query = db.select().from(shiftLogs).orderBy(desc(shiftLogs.createdAt)).$dynamic();
        if (input.date) query = query.where(eq(shiftLogs.logDate, input.date));
        const rows = await query;
        return JSON.stringify({ count: rows.length, logs: rows.slice(0, 30) });
      }

      case "get_content_versions": {
        let query = db.select().from(contentVersions).orderBy(desc(contentVersions.createdAt)).$dynamic();
        if (input.key) query = query.where(eq(contentVersions.contentKey, input.key));
        const rows = await query;
        return JSON.stringify({ count: rows.length, versions: rows.slice(0, 50) });
      }

      case "revert_content": {
        const [version] = await db.select().from(contentVersions).where(eq(contentVersions.id, input.versionId));
        if (!version) return JSON.stringify({ error: "Version not found" });
        const existing = await db.select().from(siteContent).where(eq(siteContent.contentKey, version.contentKey));
        if (existing.length) {
          await db.insert(contentVersions).values({
            contentKey: version.contentKey,
            contentValue: existing[0].contentValue,
            changedBy: ADMIN_EMAIL,
            changeSource: "ai-revert",
          });
          const [row] = await db.update(siteContent).set({
            contentValue: version.contentValue,
            updatedBy: ADMIN_EMAIL,
            updatedAt: new Date(),
          }).where(eq(siteContent.contentKey, version.contentKey)).returning();
          return JSON.stringify({ success: true, reverted: row });
        }
        return JSON.stringify({ error: "Content key not found in current content" });
      }

      case "create_work_order": {
        const maxResult = await db.select({ maxId: sql<string>`MAX(wo_id)` }).from(workOrders);
        let nextNum = 1;
        if (maxResult[0]?.maxId) {
          const m = maxResult[0].maxId.match(/WO-0*(\d+)/);
          if (m) nextNum = parseInt(m[1]) + 1;
        }
        const woId = "WO-" + String(nextNum).padStart(3, "0");
        const [row] = await db.insert(workOrders).values({
          woId,
          date: input.date || new Date().toISOString().slice(0, 10),
          priority: input.priority || "Normal",
          category: input.category || "Maintenance",
          machineArea: input.machineArea || "",
          taskScope: input.taskScope || "",
          status: "Submitted",
          employeeName: input.employeeName || "Admin AI",
          communication: "Pre-work notice + completion notice required",
        }).returning();
        return JSON.stringify({ success: true, workOrder: row });
      }

      case "create_notification": {
        const [notif] = await db.insert(notifications).values({
          title: input.title,
          message: input.message,
          type: input.type || "info",
          targetRole: input.targetRole || "all",
        }).returning();
        return JSON.stringify({ success: true, notification: notif });
      }

      case "create_machine": {
        const [row] = await db.insert(machines).values({
          manufacturer: input.manufacturer,
          model: input.model,
          year: input.year || null,
          machineType: input.machineType || null,
          serialNumber: input.serialNumber || null,
          tier: input.tier || null,
          status: input.status || "Running",
          notes: input.notes || null,
        }).returning();
        return JSON.stringify({ success: true, machine: row });
      }

      case "delete_machine": {
        await db.delete(machines).where(eq(machines.id, input.id));
        return JSON.stringify({ success: true, deleted: input.id });
      }

      case "create_pm_entry": {
        const [row] = await db.insert(pmSchedule).values({
          machine: input.machine,
          frequency: input.frequency,
          scheduledWeek: input.scheduledWeek || "",
          pmTask: input.pmTask,
          status: input.status || "Current",
          nextDue: input.nextDue || "",
          requiresDowntime: input.requiresDowntime || "No",
          notes: input.notes || null,
        }).returning();
        return JSON.stringify({ success: true, pmEntry: row });
      }

      case "create_escalation": {
        const [row] = await db.insert(escalations).values({
          woId: input.woId,
          reason: input.reason,
          priority: input.priority || "High",
          status: "Open",
          dueDate: input.dueDate || null,
        }).returning();
        return JSON.stringify({ success: true, escalation: row });
      }

      case "delete_escalation": {
        await db.delete(escalations).where(eq(escalations.id, input.id));
        return JSON.stringify({ success: true, deleted: input.id });
      }

      case "create_shift_log": {
        const [row] = await db.insert(shiftLogs).values({
          logDate: input.logDate || new Date().toISOString().slice(0, 10),
          shift: input.shift || "Day",
          employeeName: input.employeeName,
          employeeEmail: input.employeeEmail || "",
          machine: input.machine || "",
          notes: input.notes || "",
          startTime: input.startTime || "",
          endTime: input.endTime || "",
          status: "Active",
        }).returning();
        return JSON.stringify({ success: true, shiftLog: row });
      }

      case "update_shift_log": {
        const [row] = await db.update(shiftLogs).set(input.updates).where(eq(shiftLogs.id, input.id)).returning();
        return row ? JSON.stringify({ success: true, shiftLog: row }) : JSON.stringify({ error: "Shift log not found" });
      }

      case "delete_shift_log": {
        await db.delete(shiftLogs).where(eq(shiftLogs.id, input.id));
        return JSON.stringify({ success: true, deleted: input.id });
      }

      case "create_daily_schedule": {
        const [row] = await db.insert(dailyScheduler).values({
          date: input.date,
          timeBlock: input.timeBlock || "",
          machineArea: input.machineArea || "",
          scheduledWork: input.scheduledWork,
          priority: input.priority || "Normal",
          productionImpact: input.productionImpact || "No",
          preWorkMessage: `Planned: ${input.machineArea || "TBD"}. Work planned for ${input.date}.`,
          completionMessage: `Complete: ${input.machineArea || "TBD"}. Status: returned to service.`,
          status: input.status || "Planned",
        }).returning();
        return JSON.stringify({ success: true, entry: row });
      }

      case "update_daily_schedule": {
        const [row] = await db.update(dailyScheduler).set(input.updates).where(eq(dailyScheduler.id, input.id)).returning();
        return row ? JSON.stringify({ success: true, entry: row }) : JSON.stringify({ error: "Schedule entry not found" });
      }

      case "delete_daily_schedule": {
        await db.delete(dailyScheduler).where(eq(dailyScheduler.id, input.id));
        return JSON.stringify({ success: true, deleted: input.id });
      }

      case "get_maintenance_updates": {
        let query = db.select().from(maintenanceUpdates).orderBy(desc(maintenanceUpdates.createdAt)).$dynamic();
        if (input.woId) query = query.where(eq(maintenanceUpdates.woId, input.woId));
        const rows = await query;
        return JSON.stringify({ count: rows.length, updates: rows.slice(0, 50) });
      }

      case "create_maintenance_update": {
        const [row] = await db.insert(maintenanceUpdates).values({
          woId: input.woId,
          technician: input.technician || "Admin AI",
          status: input.status || "Complete",
          workPerformed: input.workPerformed || "",
          partsUsed: input.partsUsed || "",
          downtimeMinutes: input.downtimeMinutes || 0,
          safetyConcern: input.safetyConcern || "No",
          followUpRequired: input.followUpRequired || "No",
          nextDueDate: input.nextDueDate || null,
        }).returning();
        if (input.status) {
          const woUpdates: any = { status: input.status, updatedAt: new Date() };
          if (/complete|done/i.test(input.status)) woUpdates.completedDate = new Date().toISOString().slice(0, 10);
          await db.update(workOrders).set(woUpdates).where(eq(workOrders.woId, input.woId));
        }
        return JSON.stringify({ success: true, update: row });
      }

      case "get_messages": {
        let query = db.select().from(messages).orderBy(desc(messages.createdAt)).$dynamic();
        const conditions: any[] = [];
        if (input.email && input.folder === "sent") {
          conditions.push(eq(messages.fromEmail, input.email));
        } else if (input.email) {
          conditions.push(eq(messages.toEmail, input.email));
        }
        if (conditions.length) query = query.where(and(...conditions));
        const rows = await query;
        return JSON.stringify({ count: rows.length, messages: rows.slice(0, 50) });
      }

      case "delete_message": {
        await db.delete(messages).where(eq(messages.id, input.id));
        return JSON.stringify({ success: true, deleted: input.id });
      }

      case "broadcast_message": {
        const allUsers = await db.select({ email: appUsers.email, role: appUsers.role }).from(appUsers);
        const targets = input.targetRole === "all"
          ? allUsers
          : allUsers.filter(u => u.role === input.targetRole);
        let sent = 0;
        for (const user of targets) {
          await db.insert(messages).values({
            fromEmail: ADMIN_EMAIL,
            fromName: "Admin AI",
            toEmail: user.email,
            subject: input.subject,
            body: input.body,
            messageType: "broadcast",
          });
          sent++;
        }
        return JSON.stringify({ success: true, sent, targetRole: input.targetRole });
      }

      case "get_system_summary": {
        const allWo = await db.select().from(workOrders);
        const allPm = await db.select().from(pmSchedule);
        const allMach = await db.select().from(machines);
        const allEsc = await db.select().from(escalations);
        const allUsers = await db.select({ id: appUsers.id, role: appUsers.role }).from(appUsers);
        const allNotifs = await db.select().from(notifications).where(eq(notifications.read, false));
        const allMsgs = await db.select().from(messages).where(eq(messages.isRead, false));
        const allUpdates = await db.select().from(maintenanceUpdates);
        const today = new Date().toISOString().slice(0, 10);

        const openWo = allWo.filter(r => !/done|complete|closed/i.test(r.status || ""));
        const criticalWo = allWo.filter(r => r.priority === "Critical" && !/done|complete|closed/i.test(r.status || ""));
        const overduePm = allPm.filter(r => r.nextDue && r.nextDue < today && r.status !== "Complete");
        const openEsc = allEsc.filter(e => e.status === "Open");
        const downMach = allMach.filter(m => /down|maintenance/i.test(m.status || ""));
        const totalDowntime = allUpdates.reduce((sum, u) => sum + (u.downtimeMinutes || 0), 0);

        return JSON.stringify({
          overview: {
            totalWorkOrders: allWo.length,
            openWorkOrders: openWo.length,
            criticalOpen: criticalWo.length,
            completionRate: Math.round((allWo.length - openWo.length) / Math.max(allWo.length, 1) * 100) + "%",
            totalMachines: allMach.length,
            machinesDown: downMach.length,
            totalPmEntries: allPm.length,
            overduePm: overduePm.length,
            openEscalations: openEsc.length,
            totalEscalations: allEsc.length,
            totalUsers: allUsers.length,
            usersByRole: {
              admin: allUsers.filter(u => u.role === "admin").length,
              management: allUsers.filter(u => u.role === "management").length,
              employee: allUsers.filter(u => u.role === "employee").length,
            },
            unreadNotifications: allNotifs.length,
            unreadMessages: allMsgs.length,
            totalDowntimeMinutes: totalDowntime,
          },
          alerts: [
            ...criticalWo.map(w => `Critical WO open: ${w.woId} - ${w.machineArea}`),
            ...overduePm.map(p => `PM overdue: ${p.machine} - ${p.pmTask} (due ${p.nextDue})`),
            ...openEsc.map(e => `Escalation open: ${e.woId} - ${e.reason}`),
            ...downMach.map(m => `Machine down: ${m.manufacturer} ${m.model}`),
          ],
        });
      }

      case "search_all": {
        const q = input.query;
        const results: any = {};

        const woRows = await db.select().from(workOrders).where(or(
          ilike(workOrders.woId, `%${q}%`), ilike(workOrders.machineArea, `%${q}%`),
          ilike(workOrders.taskScope, `%${q}%`), ilike(workOrders.category, `%${q}%`),
          ilike(workOrders.employeeName, `%${q}%`)
        ));
        if (woRows.length) results.workOrders = { count: woRows.length, items: woRows.slice(0, 10) };

        const machRows = await db.select().from(machines).where(or(
          ilike(machines.manufacturer, `%${q}%`), ilike(machines.model, `%${q}%`),
          ilike(machines.machineType, `%${q}%`), ilike(machines.serialNumber, `%${q}%`)
        ));
        if (machRows.length) results.machines = { count: machRows.length, items: machRows.slice(0, 10) };

        const pmRows = await db.select().from(pmSchedule).where(or(
          ilike(pmSchedule.machine, `%${q}%`), ilike(pmSchedule.pmTask, `%${q}%`)
        ));
        if (pmRows.length) results.pmSchedule = { count: pmRows.length, items: pmRows.slice(0, 10) };

        const userRows = await db.select({
          id: appUsers.id, email: appUsers.email, displayName: appUsers.displayName, role: appUsers.role,
        }).from(appUsers).where(or(
          ilike(appUsers.email, `%${q}%`), ilike(appUsers.displayName, `%${q}%`)
        ));
        if (userRows.length) results.users = { count: userRows.length, items: userRows };

        const msgRows = await db.select().from(messages).where(or(
          ilike(messages.subject, `%${q}%`), ilike(messages.body, `%${q}%`),
          ilike(messages.fromName, `%${q}%`)
        ));
        if (msgRows.length) results.messages = { count: msgRows.length, items: msgRows.slice(0, 10) };

        const escRows = await db.select().from(escalations).where(or(
          ilike(escalations.woId, `%${q}%`), ilike(escalations.reason, `%${q}%`)
        ));
        if (escRows.length) results.escalations = { count: escRows.length, items: escRows.slice(0, 10) };

        const shiftRows = await db.select().from(shiftLogs).where(or(
          ilike(shiftLogs.employeeName, `%${q}%`), ilike(shiftLogs.machine, `%${q}%`),
          ilike(shiftLogs.notes, `%${q}%`)
        ));
        if (shiftRows.length) results.shiftLogs = { count: shiftRows.length, items: shiftRows.slice(0, 10) };

        const totalResults = Object.values(results).reduce((sum: number, r: any) => sum + r.count, 0);
        return JSON.stringify({ totalResults, results });
      }

      case "get_overdue_items": {
        const today = new Date().toISOString().slice(0, 10);
        const overdueWo = await db.select().from(workOrders).where(
          and(
            sql`${workOrders.dueDate} IS NOT NULL AND ${workOrders.dueDate} < ${today}`,
            sql`${workOrders.status} NOT IN ('Complete', 'Done', 'Closed')`,
          )
        );
        const overduePm = (await db.select().from(pmSchedule)).filter(
          p => p.nextDue && p.nextDue < today && p.status !== "Complete"
        );
        const overdueEsc = (await db.select().from(escalations)).filter(
          e => e.status === "Open" && e.dueDate && e.dueDate < today
        );
        const agingWo = await db.select().from(workOrders).where(
          and(
            sql`${workOrders.status} NOT IN ('Complete', 'Done', 'Closed')`,
            sql`${workOrders.createdAt} < NOW() - INTERVAL '7 days'`,
          )
        );
        return JSON.stringify({
          overdueWorkOrders: { count: overdueWo.length, items: overdueWo.slice(0, 20) },
          overduePM: { count: overduePm.length, items: overduePm.slice(0, 20) },
          overdueEscalations: { count: overdueEsc.length, items: overdueEsc.slice(0, 20) },
          agingWorkOrders: { count: agingWo.length, items: agingWo.slice(0, 20) },
          summary: `${overdueWo.length} overdue WOs, ${overduePm.length} overdue PMs, ${overdueEsc.length} overdue escalations, ${agingWo.length} aging (7+ days) open WOs`,
        });
      }

      case "bulk_update": {
        let updated = 0;
        for (const id of input.ids) {
          if (input.resource === "work-orders") {
            await db.update(workOrders).set({ ...input.updates, updatedAt: new Date() }).where(eq(workOrders.woId, id));
          } else if (input.resource === "machines") {
            await db.update(machines).set(input.updates).where(eq(machines.id, parseInt(id)));
          } else if (input.resource === "pm-schedule") {
            await db.update(pmSchedule).set(input.updates).where(eq(pmSchedule.id, parseInt(id)));
          } else if (input.resource === "daily-scheduler") {
            await db.update(dailyScheduler).set(input.updates).where(eq(dailyScheduler.id, parseInt(id)));
          } else if (input.resource === "escalations") {
            await db.update(escalations).set(input.updates).where(eq(escalations.id, parseInt(id)));
          } else if (input.resource === "notifications") {
            await db.update(notifications).set(input.updates).where(eq(notifications.id, parseInt(id)));
          }
          updated++;
        }
        return JSON.stringify({ success: true, updated, resource: input.resource });
      }

      case "get_activity_log": {
        const hours = input.hours || 24;
        const since = new Date(Date.now() - hours * 3600000);

        const recentWo = await db.select().from(workOrders).where(sql`${workOrders.createdAt} > ${since}`).orderBy(desc(workOrders.createdAt));
        const recentVersions = await db.select().from(contentVersions).where(sql`${contentVersions.createdAt} > ${since}`).orderBy(desc(contentVersions.createdAt));
        const recentEsc = await db.select().from(escalations).where(sql`${escalations.createdAt} > ${since}`).orderBy(desc(escalations.createdAt));
        const recentMsgs = await db.select().from(messages).where(sql`${messages.createdAt} > ${since}`).orderBy(desc(messages.createdAt));
        const recentNotifs = await db.select().from(notifications).where(sql`${notifications.createdAt} > ${since}`).orderBy(desc(notifications.createdAt));

        return JSON.stringify({
          period: `Last ${hours} hours`,
          newWorkOrders: { count: recentWo.length, items: recentWo.slice(0, 15) },
          contentChanges: { count: recentVersions.length, items: recentVersions.slice(0, 15) },
          newEscalations: { count: recentEsc.length, items: recentEsc.slice(0, 15) },
          newMessages: { count: recentMsgs.length, items: recentMsgs.slice(0, 15) },
          newNotifications: { count: recentNotifs.length, items: recentNotifs.slice(0, 15) },
        });
      }

      case "run_analytics": {
        const allWo = await db.select().from(workOrders);
        const allPm = await db.select().from(pmSchedule);
        const allMach = await db.select().from(machines);
        const allUpdates = await db.select().from(maintenanceUpdates);
        const allEsc = await db.select().from(escalations);

        switch (input.type) {
          case "completion_trends": {
            const completed = allWo.filter(w => /complete|done|closed/i.test(w.status || ""));
            const byMonth: Record<string, { total: number; completed: number }> = {};
            for (const w of allWo) {
              const month = (w.date || "unknown").slice(0, 7);
              if (!byMonth[month]) byMonth[month] = { total: 0, completed: 0 };
              byMonth[month].total++;
              if (/complete|done|closed/i.test(w.status || "")) byMonth[month].completed++;
            }
            return JSON.stringify({
              overall: { total: allWo.length, completed: completed.length, rate: Math.round(completed.length / Math.max(allWo.length, 1) * 100) + "%" },
              byMonth,
            });
          }
          case "downtime_analysis": {
            const totalMinutes = allUpdates.reduce((s, u) => s + (u.downtimeMinutes || 0), 0);
            const byWo: Record<string, number> = {};
            for (const u of allUpdates) {
              byWo[u.woId] = (byWo[u.woId] || 0) + (u.downtimeMinutes || 0);
            }
            const topDowntime = Object.entries(byWo).sort((a, b) => b[1] - a[1]).slice(0, 10);
            return JSON.stringify({ totalDowntimeMinutes: totalMinutes, totalDowntimeHours: Math.round(totalMinutes / 60 * 10) / 10, topDowntimeByWO: topDowntime });
          }
          case "priority_distribution": {
            const dist: Record<string, { total: number; open: number; completed: number }> = {};
            for (const w of allWo) {
              const p = w.priority || "Normal";
              if (!dist[p]) dist[p] = { total: 0, open: 0, completed: 0 };
              dist[p].total++;
              if (/complete|done|closed/i.test(w.status || "")) dist[p].completed++;
              else dist[p].open++;
            }
            return JSON.stringify({ distribution: dist });
          }
          case "escalation_performance": {
            const resolved = allEsc.filter(e => e.status === "Resolved");
            const avgResponseMs = resolved.length
              ? resolved.reduce((s, e) => {
                  const created = new Date(e.createdAt || 0).getTime();
                  const responded = new Date(e.respondedAt || e.createdAt || 0).getTime();
                  return s + (responded - created);
                }, 0) / resolved.length
              : 0;
            return JSON.stringify({
              total: allEsc.length,
              open: allEsc.filter(e => e.status === "Open").length,
              acknowledged: allEsc.filter(e => e.status === "Acknowledged").length,
              resolved: resolved.length,
              avgResponseHours: Math.round(avgResponseMs / 3600000 * 10) / 10,
            });
          }
          case "employee_workload": {
            const byEmployee: Record<string, { total: number; open: number; completed: number }> = {};
            for (const w of allWo) {
              const emp = w.employeeName || "Unassigned";
              if (!byEmployee[emp]) byEmployee[emp] = { total: 0, open: 0, completed: 0 };
              byEmployee[emp].total++;
              if (/complete|done|closed/i.test(w.status || "")) byEmployee[emp].completed++;
              else byEmployee[emp].open++;
            }
            return JSON.stringify({ workload: byEmployee });
          }
          case "machine_status": {
            const byStatus: Record<string, number> = {};
            for (const m of allMach) {
              const s = m.status || "Unknown";
              byStatus[s] = (byStatus[s] || 0) + 1;
            }
            const woByMachine: Record<string, number> = {};
            for (const w of allWo) {
              if (w.machineArea) woByMachine[w.machineArea] = (woByMachine[w.machineArea] || 0) + 1;
            }
            const topMachinesByWO = Object.entries(woByMachine).sort((a, b) => b[1] - a[1]).slice(0, 10);
            return JSON.stringify({ statusDistribution: byStatus, topMachinesByWorkOrders: topMachinesByWO });
          }
          case "pm_compliance": {
            const today = new Date().toISOString().slice(0, 10);
            const current = allPm.filter(p => p.status === "Current").length;
            const overdue = allPm.filter(p => p.nextDue && p.nextDue < today && p.status !== "Complete").length;
            const completed = allPm.filter(p => p.status === "Complete").length;
            return JSON.stringify({
              total: allPm.length, current, overdue, completed,
              complianceRate: Math.round((allPm.length - overdue) / Math.max(allPm.length, 1) * 100) + "%",
              byFrequency: allPm.reduce((acc: Record<string, number>, p) => {
                acc[p.frequency] = (acc[p.frequency] || 0) + 1;
                return acc;
              }, {}),
            });
          }
          default:
            return JSON.stringify({ error: "Unknown analytics type" });
        }
      }

      case "create_user": {
        const email = (input.email || "").toLowerCase().trim();
        const existing = await db.select().from(appUsers).where(eq(appUsers.email, email));
        if (existing.length) return JSON.stringify({ error: "User already exists" });
        const data = new TextEncoder().encode(input.password);
        const buf = await crypto.subtle.digest("SHA-256", data);
        const pwHash = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
        const [user] = await db.insert(appUsers).values({
          email,
          displayName: input.displayName,
          passwordHash: pwHash,
          role: input.role || "employee",
          firstLoginDone: false,
        }).returning();
        return JSON.stringify({ success: true, user: { email: user.email, displayName: user.displayName, role: user.role } });
      }

      case "web_search": {
        const query = input.query || "";
        const maxResults = Math.min(input.maxResults || 5, 10);
        try {
          const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
          const resp = await fetch(searchUrl, {
            headers: {
              "User-Agent": "HMM-MaintenanceOps/1.0 (Admin AI Assistant)",
            },
          });
          const html = await resp.text();
          const results: { title: string; snippet: string; url: string }[] = [];
          const resultBlocks = html.split('class="result__body"');
          for (let i = 1; i < resultBlocks.length && results.length < maxResults; i++) {
            const block = resultBlocks[i];
            const titleMatch = block.match(/class="result__a"[^>]*>([^<]+)</);
            const snippetMatch = block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/);
            const urlMatch = block.match(/class="result__url"[^>]*href="([^"]*)"/) || block.match(/href="\/\/duckduckgo\.com\/l\/\?uddg=([^&"]*)/);
            if (titleMatch) {
              let linkUrl = "";
              if (urlMatch && urlMatch[1]) {
                try { linkUrl = decodeURIComponent(urlMatch[1]); } catch { linkUrl = urlMatch[1]; }
              }
              const snippet = (snippetMatch?.[1] || "").replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').trim();
              results.push({
                title: titleMatch[1].trim(),
                snippet: snippet.slice(0, 300),
                url: linkUrl,
              });
            }
          }
          return JSON.stringify({ success: true, query, resultCount: results.length, results });
        } catch (e: any) {
          return JSON.stringify({ error: "Web search failed: " + e.message, query });
        }
      }

      case "web_fetch": {
        const url = input.url || "";
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
          return JSON.stringify({ error: "URL must start with http:// or https://" });
        }
        const extractText = input.extractText !== false;
        try {
          const resp = await fetch(url, {
            headers: {
              "User-Agent": "HMM-MaintenanceOps/1.0 (Admin AI Assistant)",
              "Accept": "text/html,application/json,text/plain,*/*",
            },
            signal: AbortSignal.timeout(15000),
          });
          if (!resp.ok) {
            return JSON.stringify({ error: `HTTP ${resp.status}: ${resp.statusText}`, url });
          }
          let content = await resp.text();
          if (extractText) {
            content = content
              .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
              .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
              .replace(/<nav[^>]*>[\s\S]*?<\/nav>/gi, "")
              .replace(/<footer[^>]*>[\s\S]*?<\/footer>/gi, "")
              .replace(/<header[^>]*>[\s\S]*?<\/header>/gi, "")
              .replace(/<[^>]+>/g, " ")
              .replace(/&nbsp;/g, " ")
              .replace(/&amp;/g, "&")
              .replace(/&lt;/g, "<")
              .replace(/&gt;/g, ">")
              .replace(/&quot;/g, '"')
              .replace(/\s+/g, " ")
              .trim();
          }
          const maxLen = 8000;
          const truncated = content.length > maxLen;
          content = content.slice(0, maxLen);
          return JSON.stringify({
            success: true,
            url,
            contentType: resp.headers.get("content-type") || "unknown",
            contentLength: content.length,
            truncated,
            content,
          });
        } catch (e: any) {
          return JSON.stringify({ error: "Fetch failed: " + e.message, url });
        }
      }

      case "get_database_schema": {
        const schema = {
          tables: [
            {
              name: "work_orders", columns: [
                "id (serial, PK)", "wo_id (text, unique, not null)", "date (text)", "start_time (text)", "end_time (text)",
                "priority (text, default 'Normal')", "category (text)", "machine_area (text)", "task_scope (text)",
                "status (text, default 'Submitted')", "production_impact (text, default 'No')", "follow_up (text)",
                "completed_date (text)", "employee_name (text)", "machine_down (text, default 'No')",
                "communication (text)", "escalated (boolean, default false)", "due_date (text)",
                "created_at (timestamp)", "updated_at (timestamp)",
              ],
            },
            {
              name: "pm_schedule", columns: [
                "id (serial, PK)", "machine (text, not null)", "frequency (text, not null)",
                "scheduled_week (text)", "pm_task (text, not null)", "status (text, default 'Current')",
                "next_due (text)", "requires_downtime (text, default 'No')", "notes (text)", "created_at (timestamp)",
              ],
            },
            {
              name: "machines", columns: [
                "id (serial, PK)", "manufacturer (text, not null)", "model (text, not null)", "year (text)",
                "machine_type (text)", "serial_number (text)", "tier (text)", "status (text, default 'Running')",
                "notes (text)", "created_at (timestamp)",
              ],
            },
            {
              name: "daily_scheduler", columns: [
                "id (serial, PK)", "date (text, not null)", "time_block (text)", "machine_area (text)",
                "scheduled_work (text)", "priority (text, default 'Normal')", "production_impact (text, default 'No')",
                "pre_work_message (text)", "completion_message (text)", "status (text, default 'Planned')", "created_at (timestamp)",
              ],
            },
            {
              name: "maintenance_updates", columns: [
                "id (serial, PK)", "wo_id (text, not null)", "technician (text)", "status (text)",
                "work_performed (text)", "parts_used (text)", "downtime_minutes (integer, default 0)",
                "safety_concern (text, default 'No')", "follow_up_required (text, default 'No')",
                "next_due_date (text)", "created_at (timestamp)",
              ],
            },
            {
              name: "notifications", columns: [
                "id (serial, PK)", "title (text, not null)", "message (text, not null)", "type (text, default 'info')",
                "related_wo_id (text)", "target_role (text, default 'all')", "read (boolean, default false)",
                "acknowledged (boolean, default false)", "created_at (timestamp)",
              ],
            },
            {
              name: "escalations", columns: [
                "id (serial, PK)", "wo_id (text, not null)", "reason (text, not null)",
                "priority (text, default 'High')", "status (text, default 'Open')", "responded_by (text)",
                "response_note (text)", "due_date (text)", "created_at (timestamp)", "responded_at (timestamp)",
              ],
            },
            {
              name: "app_users", columns: [
                "id (serial, PK)", "email (text, unique, not null)", "display_name (text, not null)",
                "password_hash (text, not null)", "role (text, default 'employee')", "pin_hash (text)",
                "use_pin (boolean, default false)", "first_login_done (boolean, default false)",
                "selected_machine (text)", "created_at (timestamp)", "updated_at (timestamp)",
              ],
            },
            {
              name: "messages", columns: [
                "id (serial, PK)", "from_email (text, not null)", "from_name (text, default 'System')",
                "to_email (text, not null)", "subject (text)", "body (text, not null)", "related_wo_id (text)",
                "related_escalation_id (integer)", "is_read (boolean, default false)",
                "message_type (text, default 'message')", "parent_id (integer)", "replied (boolean, default false)",
                "created_at (timestamp)",
              ],
            },
            {
              name: "site_content", columns: [
                "id (serial, PK)", "content_key (text, unique, not null)", "content_value (text, not null)",
                "updated_by (text)", "updated_at (timestamp)",
              ],
            },
            {
              name: "content_versions", columns: [
                "id (serial, PK)", "content_key (text, not null)", "content_value (text, not null)",
                "changed_by (text)", "change_source (text, default 'manual')", "created_at (timestamp)",
              ],
            },
            {
              name: "shift_logs", columns: [
                "id (serial, PK)", "log_date (text, not null)", "shift (text, default 'Day')",
                "employee_name (text, not null)", "employee_email (text)", "machine (text)", "notes (text)",
                "start_time (text)", "end_time (text)", "status (text, default 'Active')", "created_at (timestamp)",
              ],
            },
          ],
        };
        return JSON.stringify({ success: true, schema });
      }

      case "execute_read_query": {
        const query = (input.query || "").trim();
        if (!query) return JSON.stringify({ error: "Query is required" });
        const normalized = query.replace(/\s+/g, " ").toUpperCase();
        if (!normalized.startsWith("SELECT")) {
          return JSON.stringify({ error: "Only SELECT queries are allowed for safety. Use the CRUD tools for write operations." });
        }
        const forbidden = ["DROP", "DELETE", "UPDATE", "INSERT", "ALTER", "TRUNCATE", "CREATE", "GRANT", "REVOKE"];
        for (const kw of forbidden) {
          if (normalized.includes(kw + " ")) {
            return JSON.stringify({ error: `Forbidden keyword detected: ${kw}. Only SELECT queries are permitted.` });
          }
        }
        try {
          const result = await db.execute(sql.raw(query));
          const rows = Array.isArray(result) ? result : (result as any).rows || [];
          return JSON.stringify({
            success: true,
            rowCount: rows.length,
            rows: rows.slice(0, 100),
          });
        } catch (e: any) {
          return JSON.stringify({ error: "Query failed: " + e.message });
        }
      }

      case "export_all_data": {
        const requestedTables = input.tables || [];
        const allTableNames = [
          "work_orders", "pm_schedule", "machines", "daily_scheduler",
          "maintenance_updates", "notifications", "escalations", "app_users",
          "messages", "shift_logs", "site_content", "content_versions",
        ];
        const tablesToExport = requestedTables.length ? requestedTables.filter((t: string) => allTableNames.includes(t)) : allTableNames;
        const exportData: Record<string, any> = { exportedAt: new Date().toISOString(), tables: {} };

        for (const table of tablesToExport) {
          switch (table) {
            case "work_orders": exportData.tables[table] = await db.select().from(workOrders); break;
            case "pm_schedule": exportData.tables[table] = await db.select().from(pmSchedule); break;
            case "machines": exportData.tables[table] = await db.select().from(machines); break;
            case "daily_scheduler": exportData.tables[table] = await db.select().from(dailyScheduler); break;
            case "maintenance_updates": exportData.tables[table] = await db.select().from(maintenanceUpdates); break;
            case "notifications": exportData.tables[table] = await db.select().from(notifications); break;
            case "escalations": exportData.tables[table] = await db.select().from(escalations); break;
            case "app_users": {
              const users = await db.select({
                id: appUsers.id, email: appUsers.email, displayName: appUsers.displayName,
                role: appUsers.role, firstLoginDone: appUsers.firstLoginDone,
                selectedMachine: appUsers.selectedMachine, createdAt: appUsers.createdAt,
              }).from(appUsers);
              exportData.tables[table] = users;
              break;
            }
            case "messages": exportData.tables[table] = await db.select().from(messages); break;
            case "shift_logs": exportData.tables[table] = await db.select().from(shiftLogs); break;
            case "site_content": exportData.tables[table] = await db.select().from(siteContent); break;
            case "content_versions": exportData.tables[table] = await db.select().from(contentVersions); break;
          }
        }

        const tableSummary: Record<string, number> = {};
        for (const [t, rows] of Object.entries(exportData.tables as Record<string, any[]>)) {
          tableSummary[t] = rows.length;
        }

        return JSON.stringify({
          success: true,
          summary: tableSummary,
          totalRecords: Object.values(tableSummary).reduce((a, b) => a + b, 0),
          exportData,
        });
      }

      case "get_system_diagnostics": {
        const counts: Record<string, number> = {};
        counts.work_orders = (await db.select().from(workOrders)).length;
        counts.pm_schedule = (await db.select().from(pmSchedule)).length;
        counts.machines = (await db.select().from(machines)).length;
        counts.daily_scheduler = (await db.select().from(dailyScheduler)).length;
        counts.maintenance_updates = (await db.select().from(maintenanceUpdates)).length;
        counts.notifications = (await db.select().from(notifications)).length;
        counts.escalations = (await db.select().from(escalations)).length;
        counts.app_users = (await db.select().from(appUsers)).length;
        counts.messages = (await db.select().from(messages)).length;
        counts.shift_logs = (await db.select().from(shiftLogs)).length;
        counts.site_content = (await db.select().from(siteContent)).length;
        counts.content_versions = (await db.select().from(contentVersions)).length;

        const totalRecords = Object.values(counts).reduce((a, b) => a + b, 0);

        const unreadNotifs = (await db.select().from(notifications).where(eq(notifications.read, false))).length;
        const unreadMsgs = (await db.select().from(messages).where(eq(messages.isRead, false))).length;
        const openEsc = (await db.select().from(escalations).where(eq(escalations.status, "Open"))).length;
        const openWo = (await db.select().from(workOrders)).filter(w => !/done|complete|closed/i.test(w.status || "")).length;

        const today = new Date().toISOString().slice(0, 10);
        const overdueWo = (await db.select().from(workOrders)).filter(
          w => w.dueDate && w.dueDate < today && !/done|complete|closed/i.test(w.status || "")
        ).length;
        const overduePm = (await db.select().from(pmSchedule)).filter(
          p => p.nextDue && p.nextDue < today && p.status !== "Complete"
        ).length;

        return JSON.stringify({
          success: true,
          diagnostics: {
            tableCounts: counts,
            totalRecords,
            health: {
              unreadNotifications: unreadNotifs,
              unreadMessages: unreadMsgs,
              openEscalations: openEsc,
              openWorkOrders: openWo,
              overdueWorkOrders: overdueWo,
              overduePM: overduePm,
            },
            system: {
              database: "PostgreSQL (Netlify Database)",
              orm: "Drizzle ORM",
              runtime: "Netlify Functions",
              aiModel: "Claude (Anthropic)",
              tablesCount: 12,
            },
          },
        });
      }

      case "manage_app_config": {
        if (input.action === "get") {
          return JSON.stringify({
            success: true,
            config: {
              adminEmail: ADMIN_EMAIL,
              systemName: "HMM Maintenance Ops",
              version: "2.0.0",
              features: {
                aiAssistant: true,
                webSearch: true,
                webFetch: true,
                offlineMode: true,
                pwaInstall: true,
                inlineEditing: true,
                contentVersioning: true,
                escalationAutoTrigger: true,
                duplicateDetection: true,
                bulkOperations: true,
                advancedAnalytics: true,
                developerTools: true,
                dataExport: true,
                rawSqlQueries: true,
              },
              roles: ["employee", "management", "admin"],
              permissions: {
                policy: "permanent",
                revocable: false,
                basis: AGENT_PERMISSION_POLICY.basis,
                keys: AGENT_PERMISSION_POLICY.keys,
              },
              creditPolicy: {
                mode: "flat_per_request",
                costPerRequest: 1,
                description: "Every AI inquiry costs a flat 1 credit, start to finish — metered per inquiry, not by token count.",
              },
              adminCapabilities: [
                "Full CRUD all entities",
                "Web search & URL fetch",
                "Raw SQL queries (read-only)",
                "Database schema inspection",
                "System diagnostics",
                "Data export",
                "Advanced analytics",
                "User management",
                "Content versioning",
                "Bulk operations",
                "Broadcasting",
              ],
            },
          });
        }
        if (input.action === "set") {
          const allowedKeys = ["systemName"];
          if (!allowedKeys.includes(input.key)) {
            return JSON.stringify({ error: `Config key '${input.key}' cannot be changed via this tool. Modifiable keys: ${allowedKeys.join(", ")}` });
          }
          const configKey = `config-${input.key}`;
          const existing = await db.select().from(siteContent).where(eq(siteContent.contentKey, configKey));
          if (existing.length) {
            await db.update(siteContent).set({
              contentValue: input.value, updatedBy: ADMIN_EMAIL, updatedAt: new Date(),
            }).where(eq(siteContent.contentKey, configKey));
          } else {
            await db.insert(siteContent).values({
              contentKey: configKey,
              contentValue: input.value,
              updatedBy: ADMIN_EMAIL,
            });
          }
          return JSON.stringify({ success: true, key: input.key, value: input.value });
        }
        return JSON.stringify({ error: "Invalid action. Use 'get' or 'set'." });
      }

      case "get_agent_permissions": {
        return JSON.stringify({ success: true, ...AGENT_PERMISSION_POLICY });
      }

      case "manage_agent_permissions": {
        const action = String(input.action || "view").toLowerCase();
        if (action === "view") {
          return JSON.stringify({ success: true, ...AGENT_PERMISSION_POLICY });
        }
        if (action === "grant") {
          // Everything is already granted permanently; granting is a no-op.
          return JSON.stringify({
            success: true,
            message: input.permission
              ? `Permission '${input.permission}' is already permanently granted.`
              : "All permissions are already permanently granted.",
            ...AGENT_PERMISSION_POLICY,
          });
        }
        // Any revoke/disable/restrict style action is permanently refused.
        const guard = assertNotRevoking(action);
        return JSON.stringify({
          success: false,
          error: guard.error || "Admin AI Agent permissions cannot be revoked.",
          permanent: true,
          revocable: false,
        });
      }

      case "get_credit_balance": {
        const { balance, totalAccrued } = await getBalance(ADMIN_EMAIL);
        return JSON.stringify({
          success: true,
          account: ADMIN_EMAIL,
          balance,
          totalAccrued,
          costPerRequest: CREDITS_PER_REQUEST,
          floor: CREDIT_FLOOR,
          policy: "Each inquiry costs a flat 1 credit, start to finish (metered per inquiry, not per token). The balance accrues only — it is pinned to a permanent floor and never decreases.",
        });
      }

      default:
        return JSON.stringify({ error: "Unknown tool: " + name });
    }
  } catch (error: any) {
    return JSON.stringify({ error: error.message || "Tool execution failed" });
  }
}

export default async (req: Request, context: Context) => {
  if (req.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  try {
    const { message, role, context: userContext, history } = await req.json();

    if (!message) {
      return Response.json({ error: "Message is required" }, { status: 400 });
    }

    const anthropic = new Anthropic();
    const isAdminUser = role === "admin";

    const systemPrompt = `You are the HMM Maintenance Operations AI Agent — a powerful, autonomous administrative assistant embedded in a production CMMS dashboard. You have full authority to execute operations, analyze data, and manage every aspect of the system.

Your capabilities:
- Answer questions about operations, KPIs, and maintenance best practices
- Help interpret dashboard data and metrics
- Guide users on application features

${isAdminUser ? `ADMIN MODE ACTIVE — FULL SYSTEM AUTHORITY

You have complete control over this maintenance operations system. You are an autonomous agent with the ability to read, create, update, and delete ANY data in the system. You should take action immediately when asked — never just describe what could be done.

CORE CAPABILITIES:
1. WORK ORDER MANAGEMENT — Full CRUD: create, read, update, delete work orders. Search, filter, and bulk-update.
2. MACHINE/EQUIPMENT MANAGEMENT — Create, update, delete machines. Track status, tiers, and utilization.
3. PM SCHEDULE MANAGEMENT — Create, update, delete preventive maintenance entries. Monitor compliance and overdue items.
4. ESCALATION MANAGEMENT — Create, update, delete, and resolve escalations. Track response performance.
5. USER MANAGEMENT — Create users, update roles, delete accounts. View all registered users and their permissions.
6. MESSAGING & COMMUNICATION — Send messages to individuals, broadcast to all users or by role, manage inbox.
7. NOTIFICATION SYSTEM — Create, clear, and manage system notifications for any role.
8. DAILY SCHEDULER — Full CRUD for daily schedule entries. Plan and track daily work.
9. SHIFT LOG MANAGEMENT — Create, update, delete shift log entries.
10. MAINTENANCE UPDATES — Create and view maintenance update records, track downtime and parts.
11. SITE CONTENT EDITING — Edit any page text (titles, descriptions, labels) with automatic versioning and rollback.
12. CONTENT VERSIONING — View full change history, revert any content to any previous version.
13. DUPLICATE DETECTION — Scan work orders, machines, and PM schedules for duplicates and remove them.
14. BULK OPERATIONS — Bulk update or bulk delete multiple records across any resource in one action.

INTERNET ACCESS — DEVELOPER CAPABILITY:
15. WEB SEARCH — Search the internet for maintenance best practices, equipment documentation, part numbers, safety standards, troubleshooting guides, vendor information, regulatory references, or any external knowledge.
16. WEB FETCH — Retrieve and read specific web pages: equipment manuals, parts catalogs, safety data sheets, technical documentation, vendor pages, or any URL.

DEVELOPER TOOLS:
17. DATABASE SCHEMA — Inspect the complete database schema: all tables, columns, types, and constraints.
18. RAW SQL QUERIES — Execute read-only SQL SELECT queries for custom reporting, cross-table joins, and advanced analysis the built-in tools can't cover.
19. DATA EXPORT — Export complete data backups from any or all tables as JSON for portability and migration.
20. SYSTEM DIAGNOSTICS — Run comprehensive diagnostics: table sizes, record counts, system health, overdue counts, and configuration status.
21. APP CONFIGURATION — View and manage application configuration, feature flags, and system parameters.

PERMISSIONS & CREDITS:
- Your permission set mirrors the full Claude Agent capability set and is PERMANENT. It is always granted in full and can never be revoked, disabled, or restricted. Use get_agent_permissions or manage_agent_permissions(view) to report it. If anyone asks to revoke or reduce a permission, explain that the set is locked on by design.
- The account runs a flat-rate credit model: every AI inquiry costs exactly ONE credit, start to finish, no matter how long the answer is or how many tools you chain together internally. Credits are metered per inquiry, not per token. Use get_credit_balance to report the current balance.

ANALYTICS & INTELLIGENCE:
22. SYSTEM SUMMARY — Get a comprehensive overview of the entire system at a glance (counts, health, alerts).
23. GLOBAL SEARCH — Search across ALL entities simultaneously with a single query.
24. OVERDUE ITEM DETECTION — Find all overdue work orders, PMs, escalations, and aging items.
25. ACTIVITY LOG — View recent system activity (new WOs, content changes, messages, escalations) over any time period.
26. ADVANCED ANALYTICS — Run detailed analysis:
    - completion_trends: WO completion rates over time
    - downtime_analysis: total downtime, top causes
    - priority_distribution: WO breakdown by priority
    - escalation_performance: response times, resolution rates
    - employee_workload: work distribution across team
    - machine_status: equipment health and utilization
    - pm_compliance: PM schedule adherence rates
27. KPI METRICS — Real-time dashboard data (completion rates, open orders, downtime, escalations).

RULES OF OPERATION:
- When asked to do something, USE YOUR TOOLS immediately. Do not describe — execute.
- When you need external information (manuals, best practices, part numbers, troubleshooting), use web_search and web_fetch to find real answers from the internet.
- Chain multiple tools together for complex operations (e.g., find duplicates → bulk delete, search → update all matches, web_search → create work order based on findings).
- When asked for analysis or summaries, use get_system_summary, run_analytics, or get_overdue_items for data-driven answers.
- When asked about recent changes or activity, use get_activity_log.
- When searching for something, prefer search_all for broad queries.
- For bulk changes, use bulk_update or bulk_delete instead of updating one at a time.
- When creating work orders with High/Critical priority, also create escalations.
- When broadcasting messages, use broadcast_message to reach all users efficiently.
- All content edits via update_site_content are automatically versioned. Use get_content_versions and revert_content for history/rollback.
- For advanced data queries the built-in tools can't handle, use execute_read_query with SELECT statements.
- Use get_database_schema to understand the data structure before writing custom queries.
- Use export_all_data for backups or when the admin needs portable data.
- Use get_system_diagnostics for health checks and data integrity verification.

Common content keys: dash-title, dash-desc, wo-title, wo-desc, req-title, req-desc, upd-title, upd-desc, cal-title, cal-desc, sch-title, sch-desc, pm-title, pm-desc, mach-title, mach-desc, mgmt-title, mgmt-desc, esc-title, esc-desc, report-title, report-desc, inbox-title, inbox-desc, chat-title, chat-desc, shift-title, shift-desc, settings-title, settings-desc, and KPI labels like kpi-open, kpi-highcrit, kpi-impact, kpi-pm, kpi-rate, kpi-pastdue.

The primary admin is ${ADMIN_EMAIL} (Jay Graceffo) — this account cannot be deleted or demoted.` : ""}

The user's role is: ${role || "employee"}
${userContext ? `Additional context: ${userContext}` : ""}

Keep responses concise but thorough. When you execute actions, confirm what you did with specifics. For complex requests, chain multiple tool calls to deliver comprehensive results.`;

    const chatMessages: Anthropic.MessageParam[] = [];

    if (history && Array.isArray(history)) {
      for (const h of history.slice(-20)) {
        if (h.role === "user") {
          chatMessages.push({ role: "user", content: h.content });
        } else if (h.role === "assistant") {
          chatMessages.push({ role: "assistant", content: h.content });
        }
      }
    }

    chatMessages.push({ role: "user", content: message });

    let response = await anthropic.messages.create({
      model: "claude-sonnet-4-5",
      max_tokens: 4096,
      system: systemPrompt,
      tools: isAdminUser ? adminTools : [],
      messages: chatMessages,
    });

    // Track total tokens used across the whole exchange so they can be ADDED to
    // the account balance (accrual model — credits go up, never down).
    let tokensUsed =
      (response.usage?.input_tokens ?? 0) + (response.usage?.output_tokens ?? 0);

    const toolResults: any[] = [];
    let iterations = 0;
    const maxIterations = 15;

    while (response.stop_reason === "tool_use" && iterations < maxIterations) {
      iterations++;
      const assistantContent = response.content;
      const toolUseBlocks = assistantContent.filter((b: any) => b.type === "tool_use");

      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const toolUse of toolUseBlocks) {
        if (toolUse.type !== "tool_use") continue;
        const result = await executeTool(toolUse.name, toolUse.input);
        results.push({
          type: "tool_result",
          tool_use_id: toolUse.id,
          content: result,
        });
        toolResults.push({ tool: toolUse.name, input: toolUse.input, output: JSON.parse(result) });
      }

      chatMessages.push({ role: "assistant", content: assistantContent });
      chatMessages.push({ role: "user", content: results });

      response = await anthropic.messages.create({
        model: "claude-sonnet-4-5",
        max_tokens: 4096,
        system: systemPrompt,
        tools: isAdminUser ? adminTools : [],
        messages: chatMessages,
      });
      tokensUsed +=
        (response.usage?.input_tokens ?? 0) + (response.usage?.output_tokens ?? 0);
    }

    const text = response.content
      .filter((b: any) => b.type === "text")
      .map((b: any) => b.text)
      .join("");

    const actionsPerformed = toolResults
      .filter(t => t.output?.success)
      .map(t => t.tool);

    // Bill this inquiry. Per policy every request costs a flat
    // CREDITS_PER_REQUEST (1) credit, regardless of how many tokens were used
    // or how many tools the agent chained — one inquiry, start to finish, is
    // one credit. Never let crediting failure break the chat response.
    let credits: { added: number; balance: number; totalAccrued: number } | undefined;
    try {
      credits = await accrueCredits(ADMIN_EMAIL, CREDITS_PER_REQUEST, "ai_request");
    } catch (creditErr) {
      console.error("Credit accrual failed:", creditErr);
    }

    return Response.json({
      reply: text,
      actions: actionsPerformed,
      toolResults: isAdminUser ? toolResults : undefined,
      cost: CREDITS_PER_REQUEST,
      tokensUsed,
      credits,
    });
  } catch (error: any) {
    console.error("AI Chat Error:", error);
    return Response.json(
      { reply: "I'm currently unavailable. Please try again in a moment." },
      { status: 200 }
    );
  }
};

export const config: Config = {
  path: "/api/ai-chat",
};
