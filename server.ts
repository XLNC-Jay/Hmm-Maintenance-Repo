import "dotenv/config";
import express from "express";
import cors from "cors";
import path from "path";
import { fileURLToPath } from "url";
import { db, pool } from "./db/standalone.js";
import {
  workOrders, pmSchedule, machines, dailyScheduler, maintenanceUpdates,
  notifications, escalations, appUsers, messages, shiftLogs, siteContent,
  contentVersions,
} from "./db/schema.js";
import { eq, desc, and, or, ilike, asc, sql } from "drizzle-orm";
import Anthropic from "@anthropic-ai/sdk";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = parseInt(process.env.PORT || "3000", 10);
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || "jay.graceffo@icloud.com";

app.use(cors());
app.use(express.json({ limit: "10mb" }));
app.use(express.static(__dirname, { index: "index.html" }));

const json = (res: express.Response, data: unknown, status = 200) =>
  res.status(status).json(data);
const err = (res: express.Response, msg: string, status = 400) =>
  json(res, { error: msg }, status);

async function hashPw(pw: string): Promise<string> {
  const { createHash } = await import("crypto");
  return createHash("sha256").update(pw).digest("hex");
}

async function sendAdminInbox(subject: string, body: string, type = "system", relatedWoId?: string) {
  await db.insert(messages).values({
    fromEmail: "system@hmmmaintenance.ops",
    fromName: "System",
    toEmail: ADMIN_EMAIL,
    subject,
    body,
    messageType: type,
    relatedWoId: relatedWoId || null,
  });
}

// ────────────────────────────────────────
// AUTH ROUTES
// ────────────────────────────────────────

app.post("/api/auth/login", async (req, res) => {
  try {
    const { email: rawEmail, password, pin } = req.body;
    const email = (rawEmail || "").toLowerCase().trim();
    if (!email) return err(res, "Email is required");

    const [user] = await db.select().from(appUsers).where(eq(appUsers.email, email));
    if (!user) return err(res, "Invalid credentials", 401);

    if (pin && user.usePin && user.pinHash) {
      const pinH = await hashPw(pin);
      if (pinH !== user.pinHash) return err(res, "Invalid PIN", 401);
    } else {
      const pwH = await hashPw(password || "");
      if (pwH !== user.passwordHash) return err(res, "Invalid credentials", 401);
    }

    json(res, {
      email: user.email, displayName: user.displayName, role: user.role,
      firstLoginDone: user.firstLoginDone, usePin: user.usePin,
      selectedMachine: user.selectedMachine,
    });
  } catch (e: any) { err(res, e.message, 500); }
});

app.post("/api/auth/register", async (req, res) => {
  try {
    const email = (req.body.email || "").toLowerCase().trim();
    const password = req.body.password || "";
    const displayName = req.body.displayName || email.split("@")[0];
    const role = email === ADMIN_EMAIL ? "admin" : (req.body.role || "employee");
    if (!email || !password) return err(res, "Email and password required");

    const existing = await db.select().from(appUsers).where(eq(appUsers.email, email));
    if (existing.length) return err(res, "User already exists");

    const pwH = await hashPw(password);
    const [user] = await db.insert(appUsers).values({
      email, displayName, passwordHash: pwH, role, firstLoginDone: false,
    }).returning();
    json(res, { email: user.email, displayName: user.displayName, role: user.role }, 201);
  } catch (e: any) { err(res, e.message, 500); }
});

app.post("/api/auth/setup-pin", async (req, res) => {
  try {
    const email = (req.body.email || "").toLowerCase().trim();
    const pin = req.body.pin || "";
    if (!email || !pin || pin.length !== 4) return err(res, "Valid 4-digit PIN required");
    const pinH = await hashPw(pin);
    const [user] = await db.update(appUsers).set({
      pinHash: pinH, usePin: true, firstLoginDone: true, updatedAt: new Date(),
    }).where(eq(appUsers.email, email)).returning();
    user ? json(res, { success: true }) : err(res, "User not found", 404);
  } catch (e: any) { err(res, e.message, 500); }
});

app.post("/api/auth/change-password", async (req, res) => {
  try {
    const email = (req.body.email || "").toLowerCase().trim();
    const newPassword = req.body.newPassword || "";
    if (!email || !newPassword) return err(res, "Email and new password required");
    const pwH = await hashPw(newPassword);
    const [user] = await db.update(appUsers).set({
      passwordHash: pwH, firstLoginDone: true, updatedAt: new Date(),
    }).where(eq(appUsers.email, email)).returning();
    user ? json(res, { success: true }) : err(res, "User not found", 404);
  } catch (e: any) { err(res, e.message, 500); }
});

app.post("/api/auth/complete-first-login", async (req, res) => {
  try {
    const email = (req.body.email || "").toLowerCase().trim();
    const [user] = await db.update(appUsers).set({
      firstLoginDone: true, updatedAt: new Date(),
    }).where(eq(appUsers.email, email)).returning();
    user ? json(res, { success: true }) : err(res, "User not found", 404);
  } catch (e: any) { err(res, e.message, 500); }
});

app.post("/api/auth/select-machine", async (req, res) => {
  try {
    const email = (req.body.email || "").toLowerCase().trim();
    const [user] = await db.update(appUsers).set({
      selectedMachine: req.body.machine, updatedAt: new Date(),
    }).where(eq(appUsers.email, email)).returning();
    user ? json(res, { success: true }) : err(res, "User not found", 404);
  } catch (e: any) { err(res, e.message, 500); }
});

app.post("/api/auth/seed-admin", async (req, res) => {
  try {
    const existing = await db.select().from(appUsers).where(eq(appUsers.email, ADMIN_EMAIL));
    if (existing.length) return json(res, { exists: true });
    const pwH = await hashPw("Graceffo1990!");
    await db.insert(appUsers).values({
      email: ADMIN_EMAIL, displayName: "Jay Graceffo",
      passwordHash: pwH, role: "admin", firstLoginDone: true,
    });
    json(res, { created: true }, 201);
  } catch (e: any) { err(res, e.message, 500); }
});

app.get("/api/auth/users", async (_req, res) => {
  try {
    const rows = await db.select({
      id: appUsers.id, email: appUsers.email, displayName: appUsers.displayName,
      role: appUsers.role, selectedMachine: appUsers.selectedMachine,
      firstLoginDone: appUsers.firstLoginDone, usePin: appUsers.usePin,
    }).from(appUsers).orderBy(asc(appUsers.displayName));
    json(res, rows);
  } catch (e: any) { err(res, e.message, 500); }
});

app.put("/api/auth/update-role", async (req, res) => {
  try {
    const email = (req.body.email || "").toLowerCase().trim();
    if (email === ADMIN_EMAIL) return err(res, "Cannot change the primary admin's role", 403);
    const [user] = await db.update(appUsers).set({
      role: req.body.role, updatedAt: new Date(),
    }).where(eq(appUsers.email, email)).returning();
    user ? json(res, { email: user.email, role: user.role }) : err(res, "User not found", 404);
  } catch (e: any) { err(res, e.message, 500); }
});

app.delete("/api/auth/delete-user", async (req, res) => {
  try {
    const email = (req.query.email as string || "").toLowerCase().trim();
    if (email === ADMIN_EMAIL) return err(res, "Cannot delete the primary admin account", 403);
    if (!email) return err(res, "Email required");
    await db.delete(appUsers).where(eq(appUsers.email, email));
    json(res, { deleted: true });
  } catch (e: any) { err(res, e.message, 500); }
});

// ────────────────────────────────────────
// MESSAGES / INBOX
// ────────────────────────────────────────

app.get("/api/messages", async (req, res) => {
  try {
    const userEmail = req.query.email as string || "";
    const folder = req.query.folder as string || "inbox";
    const msgType = req.query.type as string || "";

    let query = db.select().from(messages).orderBy(desc(messages.createdAt)).$dynamic();
    const conditions: any[] = [];
    if (folder === "inbox" && userEmail) conditions.push(eq(messages.toEmail, userEmail));
    else if (folder === "sent" && userEmail) conditions.push(eq(messages.fromEmail, userEmail));
    if (msgType) conditions.push(eq(messages.messageType, msgType));
    if (conditions.length) query = query.where(and(...conditions));
    json(res, await query);
  } catch (e: any) { err(res, e.message, 500); }
});

app.get("/api/messages/unread-count", async (req, res) => {
  try {
    const email = req.query.email as string || "";
    if (!email) return json(res, { count: 0 });
    const rows = await db.select().from(messages).where(
      and(eq(messages.toEmail, email), eq(messages.isRead, false))
    );
    json(res, { count: rows.length });
  } catch (e: any) { err(res, e.message, 500); }
});

app.get("/api/messages/:id", async (req, res) => {
  try {
    const [row] = await db.select().from(messages).where(eq(messages.id, parseInt(req.params.id)));
    row ? json(res, row) : err(res, "Not found", 404);
  } catch (e: any) { err(res, e.message, 500); }
});

app.post("/api/messages", async (req, res) => {
  try {
    const body = req.body;
    const [msg] = await db.insert(messages).values({
      fromEmail: body.fromEmail || "",
      fromName: body.fromName || "Unknown",
      toEmail: body.toEmail || ADMIN_EMAIL,
      subject: body.subject || "",
      body: body.body || "",
      relatedWoId: body.relatedWoId || null,
      relatedEscalationId: body.relatedEscalationId || null,
      messageType: body.messageType || "message",
      parentId: body.parentId || null,
    }).returning();
    if (body.parentId) {
      await db.update(messages).set({ replied: true }).where(eq(messages.id, body.parentId));
    }
    await sendAdminInbox(
      `New message: ${body.subject || "No subject"}`,
      `From: ${body.fromName || body.fromEmail}\n${body.body}`,
      "notification", body.relatedWoId
    );
    json(res, msg, 201);
  } catch (e: any) { err(res, e.message, 500); }
});

app.post("/api/messages/mark-all-read", async (req, res) => {
  try {
    const email = req.body.email || "";
    if (email) {
      await db.update(messages).set({ isRead: true }).where(
        and(eq(messages.toEmail, email), eq(messages.isRead, false))
      );
    }
    json(res, { success: true });
  } catch (e: any) { err(res, e.message, 500); }
});

app.put("/api/messages/:id", async (req, res) => {
  try {
    const updates: any = {};
    if (req.body.isRead !== undefined) updates.isRead = req.body.isRead;
    if (req.body.replied !== undefined) updates.replied = req.body.replied;
    const [row] = await db.update(messages).set(updates).where(eq(messages.id, parseInt(req.params.id))).returning();
    row ? json(res, row) : err(res, "Not found", 404);
  } catch (e: any) { err(res, e.message, 500); }
});

// ────────────────────────────────────────
// SHIFT LOGS
// ────────────────────────────────────────

app.get("/api/shift-logs", async (req, res) => {
  try {
    const dateFilter = req.query.date as string || "";
    let query = db.select().from(shiftLogs).orderBy(desc(shiftLogs.createdAt)).$dynamic();
    if (dateFilter) query = query.where(eq(shiftLogs.logDate, dateFilter));
    json(res, await query);
  } catch (e: any) { err(res, e.message, 500); }
});

app.post("/api/shift-logs", async (req, res) => {
  try {
    const body = req.body;
    const [row] = await db.insert(shiftLogs).values({
      logDate: body.logDate || new Date().toISOString().slice(0, 10),
      shift: body.shift || "Day",
      employeeName: body.employeeName || "",
      employeeEmail: body.employeeEmail || "",
      machine: body.machine || "",
      notes: body.notes || "",
      startTime: body.startTime || "",
      endTime: body.endTime || "",
      status: body.status || "Active",
    }).returning();
    await sendAdminInbox(
      `Shift Log: ${body.employeeName} - ${body.logDate}`,
      `Machine: ${body.machine}\nShift: ${body.shift}\nNotes: ${body.notes || "None"}`,
      "shift_log"
    );
    json(res, row, 201);
  } catch (e: any) { err(res, e.message, 500); }
});

app.put("/api/shift-logs/:id", async (req, res) => {
  try {
    const [row] = await db.update(shiftLogs).set(req.body).where(eq(shiftLogs.id, parseInt(req.params.id))).returning();
    row ? json(res, row) : err(res, "Not found", 404);
  } catch (e: any) { err(res, e.message, 500); }
});

// ────────────────────────────────────────
// WORK ORDERS
// ────────────────────────────────────────

app.get("/api/work-orders", async (req, res) => {
  try {
    const search = req.query.search as string || "";
    const statusFilter = req.query.status as string || "";
    const priorityFilter = req.query.priority as string || "";
    let query = db.select().from(workOrders).orderBy(desc(workOrders.createdAt)).$dynamic();
    const conditions: any[] = [];
    if (search) {
      conditions.push(or(
        ilike(workOrders.woId, `%${search}%`),
        ilike(workOrders.machineArea, `%${search}%`),
        ilike(workOrders.taskScope, `%${search}%`),
        ilike(workOrders.category, `%${search}%`)
      ));
    }
    if (statusFilter) conditions.push(eq(workOrders.status, statusFilter));
    if (priorityFilter) conditions.push(eq(workOrders.priority, priorityFilter));
    if (conditions.length) query = query.where(and(...conditions));
    json(res, await query);
  } catch (e: any) { err(res, e.message, 500); }
});

app.get("/api/work-orders/:woId", async (req, res) => {
  try {
    const [row] = await db.select().from(workOrders).where(eq(workOrders.woId, req.params.woId));
    row ? json(res, row) : err(res, "Not found", 404);
  } catch (e: any) { err(res, e.message, 500); }
});

app.post("/api/work-orders", async (req, res) => {
  try {
    const body = req.body;
    const maxResult = await db.select({ maxId: sql<string>`MAX(wo_id)` }).from(workOrders);
    let nextNum = 1;
    if (maxResult[0]?.maxId) {
      const m = maxResult[0].maxId.match(/WO-0*(\d+)/);
      if (m) nextNum = parseInt(m[1]) + 1;
    }
    const woId = "WO-" + String(nextNum).padStart(3, "0");
    const [row] = await db.insert(workOrders).values({
      woId,
      date: body.date || new Date().toISOString().slice(0, 10),
      startTime: body.startTime || "08:00 AM",
      endTime: body.endTime || "09:00 AM",
      priority: body.priority || "Normal",
      category: body.category || "Maintenance",
      machineArea: body.machineArea || "",
      taskScope: body.taskScope || "",
      status: "Submitted",
      productionImpact: body.productionImpact || "No",
      machineDown: body.machineDown || "No",
      followUp: body.machineDown === "Yes" ? "Machine Down - coordinate downtime with Joe" : null,
      employeeName: body.employeeName || "",
      communication: "Pre-work notice + completion notice required",
      escalated: false,
      dueDate: body.dueDate || null,
    }).returning();

    await db.insert(dailyScheduler).values({
      date: row.date || new Date().toISOString().slice(0, 10),
      timeBlock: `${row.startTime} - ${row.endTime}`,
      machineArea: row.machineArea,
      scheduledWork: row.taskScope,
      priority: row.priority,
      productionImpact: row.productionImpact,
      preWorkMessage: `Planned maintenance update: ${row.machineArea}. Work planned for ${row.date} ${row.startTime}. Expected impact: ${row.productionImpact}.`,
      completionMessage: `Maintenance complete: ${row.machineArea}. Status: returned to service/waiting.`,
      status: "Planned",
    });

    await db.insert(notifications).values({
      title: `New Work Order ${woId}`,
      message: `${row.category} - ${row.machineArea}: ${row.taskScope}`,
      type: row.priority === "High" || row.priority === "Critical" ? "warning" : "info",
      relatedWoId: woId, targetRole: "all",
    });

    await sendAdminInbox(
      `Work Order Created: ${woId}`,
      `Category: ${row.category}\nMachine: ${row.machineArea}\nTask: ${row.taskScope}\nPriority: ${row.priority}\nSubmitted by: ${row.employeeName}`,
      "work_order", woId
    );

    if (body.priority === "High" || body.priority === "Critical" || body.machineDown === "Yes") {
      const dueDate = new Date();
      dueDate.setDate(dueDate.getDate() + (body.priority === "Critical" ? 1 : 3));
      await db.insert(escalations).values({
        woId,
        reason: body.machineDown === "Yes"
          ? `Machine Down: ${row.machineArea} - ${row.taskScope}`
          : `${body.priority} priority: ${row.machineArea} - ${row.taskScope}`,
        priority: body.priority || "High",
        status: "Open",
        dueDate: dueDate.toISOString().slice(0, 10),
      });
      await db.update(workOrders).set({ escalated: true, dueDate: dueDate.toISOString().slice(0, 10) }).where(eq(workOrders.woId, woId));
      await db.insert(notifications).values({
        title: `Escalation: ${woId}`,
        message: `Requires management attention: ${row.machineArea} - ${row.taskScope}`,
        type: "critical", relatedWoId: woId, targetRole: "management",
      });
    }

    json(res, row, 201);
  } catch (e: any) { err(res, e.message, 500); }
});

app.put("/api/work-orders/:woId", async (req, res) => {
  try {
    const body = req.body;
    const updates: any = {};
    if (body.status) updates.status = body.status;
    if (body.priority) updates.priority = body.priority;
    if (body.followUp !== undefined) updates.followUp = body.followUp;
    if (body.communication) updates.communication = body.communication;
    if (body.completedDate) updates.completedDate = body.completedDate;
    if (body.escalated !== undefined) updates.escalated = body.escalated;
    if (body.dueDate !== undefined) updates.dueDate = body.dueDate;
    updates.updatedAt = new Date();
    if (/complete|done/i.test(body.status || "")) {
      updates.completedDate = new Date().toISOString().slice(0, 10);
    }
    const [row] = await db.update(workOrders).set(updates).where(eq(workOrders.woId, req.params.woId)).returning();
    if (row) {
      await sendAdminInbox(
        `Work Order Updated: ${req.params.woId}`,
        `Status: ${row.status}\nMachine: ${row.machineArea}\nTask: ${row.taskScope}`,
        "work_order_update", req.params.woId
      );
    }
    row ? json(res, row) : err(res, "Not found", 404);
  } catch (e: any) { err(res, e.message, 500); }
});

app.delete("/api/work-orders/:woId", async (req, res) => {
  try {
    await db.delete(workOrders).where(eq(workOrders.woId, req.params.woId));
    json(res, { deleted: true });
  } catch (e: any) { err(res, e.message, 500); }
});

// ────────────────────────────────────────
// MAINTENANCE UPDATES
// ────────────────────────────────────────

app.get("/api/maintenance-updates", async (req, res) => {
  try {
    const woFilter = req.query.woId as string;
    let query = db.select().from(maintenanceUpdates).orderBy(desc(maintenanceUpdates.createdAt)).$dynamic();
    if (woFilter) query = query.where(eq(maintenanceUpdates.woId, woFilter));
    json(res, await query);
  } catch (e: any) { err(res, e.message, 500); }
});

app.post("/api/maintenance-updates", async (req, res) => {
  try {
    const body = req.body;
    const [update] = await db.insert(maintenanceUpdates).values({
      woId: body.woId,
      technician: body.technician || "",
      status: body.status || "Complete",
      workPerformed: body.workPerformed || "",
      partsUsed: body.partsUsed || "",
      downtimeMinutes: body.downtimeMinutes || 0,
      safetyConcern: body.safetyConcern || "No",
      followUpRequired: body.followUpRequired || "No",
      nextDueDate: body.nextDueDate || null,
    }).returning();

    const woUpdates: any = {
      status: body.status || "Complete",
      updatedAt: new Date(),
      communication: `${body.workPerformed || "Updated"} | Downtime: ${body.downtimeMinutes || 0} min | Parts: ${body.partsUsed || "none"}`,
    };
    if (/complete|done/i.test(body.status || "")) {
      woUpdates.completedDate = new Date().toISOString().slice(0, 10);
    }
    if (body.followUpRequired === "Yes") {
      woUpdates.followUp = "Follow-up WO required";
    }
    await db.update(workOrders).set(woUpdates).where(eq(workOrders.woId, body.woId));

    await db.insert(notifications).values({
      title: `Work Order ${body.woId} Updated`,
      message: `Status: ${body.status}. Tech: ${body.technician || "N/A"}. ${body.workPerformed || ""}`.slice(0, 200),
      type: /complete|done/i.test(body.status || "") ? "success" : "info",
      relatedWoId: body.woId, targetRole: "all",
    });

    await sendAdminInbox(
      `Maintenance Update: ${body.woId}`,
      `Tech: ${body.technician}\nStatus: ${body.status}\nWork: ${body.workPerformed}\nDowntime: ${body.downtimeMinutes} min`,
      "maintenance_update", body.woId
    );

    json(res, update, 201);
  } catch (e: any) { err(res, e.message, 500); }
});

// ────────────────────────────────────────
// PM SCHEDULE
// ────────────────────────────────────────

app.get("/api/pm-schedule", async (req, res) => {
  try {
    const machineFilter = req.query.machine as string || "";
    let query = db.select().from(pmSchedule).orderBy(asc(pmSchedule.nextDue)).$dynamic();
    if (machineFilter) query = query.where(ilike(pmSchedule.machine, `%${machineFilter}%`));
    json(res, await query);
  } catch (e: any) { err(res, e.message, 500); }
});

app.post("/api/pm-schedule", async (req, res) => {
  try {
    const body = req.body;
    const [row] = await db.insert(pmSchedule).values({
      machine: body.machine, frequency: body.frequency,
      scheduledWeek: body.scheduledWeek || "", pmTask: body.pmTask,
      status: body.status || "Current", nextDue: body.nextDue || "",
      requiresDowntime: body.requiresDowntime || "No", notes: body.notes || null,
    }).returning();
    json(res, row, 201);
  } catch (e: any) { err(res, e.message, 500); }
});

app.put("/api/pm-schedule/:id", async (req, res) => {
  try {
    const [row] = await db.update(pmSchedule).set(req.body).where(eq(pmSchedule.id, parseInt(req.params.id))).returning();
    row ? json(res, row) : err(res, "Not found", 404);
  } catch (e: any) { err(res, e.message, 500); }
});

app.delete("/api/pm-schedule/:id", async (req, res) => {
  try {
    await db.delete(pmSchedule).where(eq(pmSchedule.id, parseInt(req.params.id)));
    json(res, { deleted: true });
  } catch (e: any) { err(res, e.message, 500); }
});

// ────────────────────────────────────────
// MACHINES
// ────────────────────────────────────────

app.get("/api/machines", async (req, res) => {
  try {
    const search = req.query.search as string || "";
    let query = db.select().from(machines).orderBy(asc(machines.manufacturer)).$dynamic();
    if (search) {
      query = query.where(or(
        ilike(machines.manufacturer, `%${search}%`),
        ilike(machines.model, `%${search}%`),
        ilike(machines.machineType, `%${search}%`)
      ));
    }
    json(res, await query);
  } catch (e: any) { err(res, e.message, 500); }
});

app.post("/api/machines", async (req, res) => {
  try {
    const [row] = await db.insert(machines).values(req.body).returning();
    json(res, row, 201);
  } catch (e: any) { err(res, e.message, 500); }
});

app.put("/api/machines/:id", async (req, res) => {
  try {
    const [row] = await db.update(machines).set(req.body).where(eq(machines.id, parseInt(req.params.id))).returning();
    row ? json(res, row) : err(res, "Not found", 404);
  } catch (e: any) { err(res, e.message, 500); }
});

// ────────────────────────────────────────
// DAILY SCHEDULER
// ────────────────────────────────────────

app.get("/api/daily-scheduler", async (req, res) => {
  try {
    const dateFilter = req.query.date as string || "";
    let query = db.select().from(dailyScheduler).orderBy(asc(dailyScheduler.date)).$dynamic();
    if (dateFilter) query = query.where(eq(dailyScheduler.date, dateFilter));
    json(res, await query);
  } catch (e: any) { err(res, e.message, 500); }
});

app.post("/api/daily-scheduler", async (req, res) => {
  try {
    const body = req.body;
    const [row] = await db.insert(dailyScheduler).values({
      date: body.date, timeBlock: body.timeBlock || "",
      machineArea: body.machineArea || "", scheduledWork: body.scheduledWork || "",
      priority: body.priority || "Normal", productionImpact: body.productionImpact || "No",
      preWorkMessage: body.preWorkMessage || `Planned maintenance update: ${body.machineArea}. Work planned for ${body.date}. Expected impact: ${body.productionImpact || "No"}.`,
      completionMessage: body.completionMessage || `Maintenance complete: ${body.machineArea}. Status: returned to service/waiting.`,
      status: body.status || "Planned",
    }).returning();
    json(res, row, 201);
  } catch (e: any) { err(res, e.message, 500); }
});

app.put("/api/daily-scheduler/:id", async (req, res) => {
  try {
    const [row] = await db.update(dailyScheduler).set(req.body).where(eq(dailyScheduler.id, parseInt(req.params.id))).returning();
    row ? json(res, row) : err(res, "Not found", 404);
  } catch (e: any) { err(res, e.message, 500); }
});

// ────────────────────────────────────────
// NOTIFICATIONS
// ────────────────────────────────────────

app.get("/api/notifications", async (req, res) => {
  try {
    const unreadOnly = req.query.unread === "true";
    const role = req.query.role as string || "all";
    let query = db.select().from(notifications).orderBy(desc(notifications.createdAt)).$dynamic();
    const conditions: any[] = [];
    if (unreadOnly) conditions.push(eq(notifications.read, false));
    if (role !== "all") conditions.push(or(eq(notifications.targetRole, role), eq(notifications.targetRole, "all")));
    if (conditions.length) query = query.where(and(...conditions));
    json(res, await query);
  } catch (e: any) { err(res, e.message, 500); }
});

app.put("/api/notifications/:id", async (req, res) => {
  try {
    const [row] = await db.update(notifications).set(req.body).where(eq(notifications.id, parseInt(req.params.id))).returning();
    row ? json(res, row) : err(res, "Not found", 404);
  } catch (e: any) { err(res, e.message, 500); }
});

app.post("/api/notifications/mark-all-read", async (_req, res) => {
  try {
    await db.update(notifications).set({ read: true }).where(eq(notifications.read, false));
    json(res, { success: true });
  } catch (e: any) { err(res, e.message, 500); }
});

// ────────────────────────────────────────
// ESCALATIONS
// ────────────────────────────────────────

app.get("/api/escalations", async (req, res) => {
  try {
    const statusFilter = req.query.status as string || "";
    let query = db.select().from(escalations).orderBy(desc(escalations.createdAt)).$dynamic();
    if (statusFilter) query = query.where(eq(escalations.status, statusFilter));
    json(res, await query);
  } catch (e: any) { err(res, e.message, 500); }
});

app.post("/api/escalations", async (req, res) => {
  try {
    const body = req.body;
    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + (body.priority === "Critical" ? 1 : 3));
    const [row] = await db.insert(escalations).values({
      woId: body.woId, reason: body.reason, priority: body.priority || "High",
      status: "Open", dueDate: body.dueDate || dueDate.toISOString().slice(0, 10),
    }).returning();
    await db.update(workOrders).set({ escalated: true }).where(eq(workOrders.woId, body.woId));
    await db.insert(notifications).values({
      title: `Escalation: ${body.woId}`, message: body.reason,
      type: "critical", relatedWoId: body.woId, targetRole: "management",
    });
    await sendAdminInbox(
      `Escalation Created: ${body.woId}`,
      `Reason: ${body.reason}\nPriority: ${body.priority}\nDue: ${row.dueDate}`,
      "escalation", body.woId
    );
    json(res, row, 201);
  } catch (e: any) { err(res, e.message, 500); }
});

app.put("/api/escalations/:id", async (req, res) => {
  try {
    const body = req.body;
    const updates: any = {};
    if (body.status) updates.status = body.status;
    if (body.respondedBy) updates.respondedBy = body.respondedBy;
    if (body.responseNote) updates.responseNote = body.responseNote;
    if (body.dueDate) updates.dueDate = body.dueDate;
    if (body.status === "Resolved" || body.status === "Acknowledged") {
      updates.respondedAt = new Date();
    }
    const [row] = await db.update(escalations).set(updates).where(eq(escalations.id, parseInt(req.params.id))).returning();
    if (row) {
      await db.insert(notifications).values({
        title: `Escalation ${body.status}: ${row.woId}`,
        message: `${body.respondedBy || "Management"}: ${body.responseNote || "Reviewed"}`,
        type: "success", relatedWoId: row.woId, targetRole: "all",
      });
      await sendAdminInbox(
        `Escalation ${body.status}: ${row.woId}`,
        `By: ${body.respondedBy}\nNote: ${body.responseNote}`,
        "escalation_response", row.woId
      );
    }
    row ? json(res, row) : err(res, "Not found", 404);
  } catch (e: any) { err(res, e.message, 500); }
});

// ────────────────────────────────────────
// KPI / METRICS
// ────────────────────────────────────────

app.get("/api/metrics", async (_req, res) => {
  try {
    const allWo = await db.select().from(workOrders);
    const allPm = await db.select().from(pmSchedule);
    const allMachines = await db.select().from(machines);
    const allUpdates = await db.select().from(maintenanceUpdates);
    const openEsc = await db.select().from(escalations).where(eq(escalations.status, "Open"));
    const allEsc = await db.select().from(escalations);

    const today = new Date().toISOString().slice(0, 10);
    const open = allWo.filter(r => !/done|complete|closed/i.test(r.status || "")).length;
    const complete = allWo.length - open;
    const high = allWo.filter(r => /high|critical/i.test(r.priority || "")).length;
    const impact = allWo.filter(r => r.productionImpact === "Yes").length;
    const hold = allWo.filter(r => /hold|defer|waiting/i.test(r.status || "")).length;
    const tier1 = allMachines.filter(r => r.tier === "Tier 1").length;
    const pastDue = allWo.filter(r => r.dueDate && r.dueDate < today && !/done|complete|closed/i.test(r.status || "")).length;
    const totalDowntime = allUpdates.reduce((sum, u) => sum + (u.downtimeMinutes || 0), 0);
    const respondedEsc = allEsc.filter(e => e.status !== "Open").length;
    const unrespondedEsc = allEsc.filter(e => e.status === "Open").length;
    const pastDueEsc = allEsc.filter(e => e.dueDate && e.dueDate < today && e.status === "Open").length;

    const byCat: Record<string, number> = {};
    allWo.forEach(r => { byCat[r.category || "Other"] = (byCat[r.category || "Other"] || 0) + 1; });
    const byStatus: Record<string, number> = {};
    allWo.forEach(r => { byStatus[r.status || "Unknown"] = (byStatus[r.status || "Unknown"] || 0) + 1; });
    const byPriority: Record<string, number> = {};
    allWo.forEach(r => { byPriority[r.priority || "Normal"] = (byPriority[r.priority || "Normal"] || 0) + 1; });

    const machineDowntime: Record<string, number> = {};
    const machineUptime: Record<string, number> = {};
    allMachines.forEach(m => {
      const name = `${m.manufacturer} ${m.model}`;
      const down = allUpdates.filter(u => {
        const wo = allWo.find(w => w.woId === u.woId);
        return wo && wo.machineArea?.includes(m.model);
      }).reduce((s, u) => s + (u.downtimeMinutes || 0), 0);
      machineDowntime[name] = down;
      machineUptime[name] = Math.max(0, 480 * 22 - down);
    });

    json(res, {
      total: allWo.length, open, complete,
      rate: Math.round(complete / Math.max(allWo.length, 1) * 100),
      high, impact, hold, pastDue,
      pmCount: allPm.length, tier1, machineCount: allMachines.length,
      escalationsOpen: openEsc.length,
      respondedEsc, unrespondedEsc, pastDueEsc,
      totalDowntime,
      byCat, byStatus, byPriority,
      machineDowntime, machineUptime,
    });
  } catch (e: any) { err(res, e.message, 500); }
});

// ────────────────────────────────────────
// SITE CONTENT
// ────────────────────────────────────────

app.get("/api/site-content", async (_req, res) => {
  try {
    const rows = await db.select().from(siteContent).orderBy(asc(siteContent.contentKey));
    json(res, rows);
  } catch (e: any) { err(res, e.message, 500); }
});

app.put("/api/site-content/:key", async (req, res) => {
  try {
    const body = req.body;
    const key = decodeURIComponent(req.params.key);
    const existing = await db.select().from(siteContent).where(eq(siteContent.contentKey, key));
    if (existing.length) {
      await db.insert(contentVersions).values({
        contentKey: key, contentValue: existing[0].contentValue,
        changedBy: existing[0].updatedBy || null,
        changeSource: body.changeSource || "manual",
      });
      const [row] = await db.update(siteContent).set({
        contentValue: body.contentValue,
        updatedBy: body.updatedBy || null,
        updatedAt: new Date(),
      }).where(eq(siteContent.contentKey, key)).returning();
      json(res, row);
    } else {
      const [row] = await db.insert(siteContent).values({
        contentKey: key, contentValue: body.contentValue,
        updatedBy: body.updatedBy || null,
      }).returning();
      json(res, row, 201);
    }
  } catch (e: any) { err(res, e.message, 500); }
});

app.delete("/api/site-content/:key", async (req, res) => {
  try {
    const key = decodeURIComponent(req.params.key);
    await db.delete(siteContent).where(eq(siteContent.contentKey, key));
    json(res, { deleted: true });
  } catch (e: any) { err(res, e.message, 500); }
});

// ────────────────────────────────────────
// CONTENT VERSIONS
// ────────────────────────────────────────

app.get("/api/content-versions", async (req, res) => {
  try {
    const key = req.query.key as string || "";
    const since = req.query.since as string || "";
    let query = db.select().from(contentVersions).orderBy(desc(contentVersions.createdAt)).$dynamic();
    const conditions: any[] = [];
    if (key) conditions.push(eq(contentVersions.contentKey, key));
    if (since) conditions.push(sql`${contentVersions.createdAt} >= ${new Date(since)}`);
    if (conditions.length) query = query.where(and(...conditions));
    json(res, await query);
  } catch (e: any) { err(res, e.message, 500); }
});

app.post("/api/content-versions/revert", async (req, res) => {
  try {
    const versionId = req.body.versionId;
    if (!versionId) return err(res, "versionId is required");
    const [version] = await db.select().from(contentVersions).where(eq(contentVersions.id, versionId));
    if (!version) return err(res, "Version not found", 404);

    const existing = await db.select().from(siteContent).where(eq(siteContent.contentKey, version.contentKey));
    if (existing.length) {
      await db.insert(contentVersions).values({
        contentKey: version.contentKey, contentValue: existing[0].contentValue,
        changedBy: req.body.revertedBy || "admin", changeSource: "revert",
      });
      const [row] = await db.update(siteContent).set({
        contentValue: version.contentValue,
        updatedBy: req.body.revertedBy || "admin",
        updatedAt: new Date(),
      }).where(eq(siteContent.contentKey, version.contentKey)).returning();
      json(res, { success: true, reverted: row, fromVersion: versionId });
    } else {
      const [row] = await db.insert(siteContent).values({
        contentKey: version.contentKey, contentValue: version.contentValue,
        updatedBy: req.body.revertedBy || "admin",
      }).returning();
      json(res, { success: true, restored: row, fromVersion: versionId });
    }
  } catch (e: any) { err(res, e.message, 500); }
});

app.post("/api/content-versions/revert-to-time", async (req, res) => {
  try {
    const targetTime = req.body.targetTime;
    if (!targetTime) return err(res, "targetTime is required (ISO string)");
    const targetDate = new Date(targetTime);
    const allKeys = await db.select().from(siteContent);
    const reverted: string[] = [];

    for (const current of allKeys) {
      const [closest] = await db.select().from(contentVersions)
        .where(and(
          eq(contentVersions.contentKey, current.contentKey),
          sql`${contentVersions.createdAt} <= ${targetDate}`
        ))
        .orderBy(desc(contentVersions.createdAt))
        .limit(1);

      if (closest && closest.contentValue !== current.contentValue) {
        await db.insert(contentVersions).values({
          contentKey: current.contentKey, contentValue: current.contentValue,
          changedBy: req.body.revertedBy || "admin", changeSource: "time-revert",
        });
        await db.update(siteContent).set({
          contentValue: closest.contentValue,
          updatedBy: req.body.revertedBy || "admin",
          updatedAt: new Date(),
        }).where(eq(siteContent.contentKey, current.contentKey));
        reverted.push(current.contentKey);
      }
    }
    json(res, { success: true, revertedKeys: reverted, targetTime });
  } catch (e: any) { err(res, e.message, 500); }
});

// ────────────────────────────────────────
// INLINE DATA EDIT
// ────────────────────────────────────────

app.put("/api/inline-edit", async (req, res) => {
  try {
    const body = req.body;
    const target = body.resource;
    const recordId = body.recordId;
    const field = body.field;
    const value = body.value;
    if (!target || !recordId || !field) return err(res, "resource, recordId, and field are required");

    const allowedFields: Record<string, string[]> = {
      "work-orders": ["date", "startTime", "endTime", "priority", "category", "machineArea", "taskScope", "status", "productionImpact", "followUp", "completedDate", "employeeName", "machineDown", "communication", "dueDate"],
      "machines": ["manufacturer", "model", "year", "machineType", "serialNumber", "tier", "status", "notes"],
      "pm-schedule": ["machine", "frequency", "scheduledWeek", "pmTask", "status", "nextDue", "requiresDowntime", "notes"],
      "daily-scheduler": ["date", "timeBlock", "machineArea", "scheduledWork", "priority", "productionImpact", "preWorkMessage", "completionMessage", "status"],
      "shift-logs": ["logDate", "shift", "employeeName", "machine", "notes", "startTime", "endTime", "status"],
      "escalations": ["reason", "priority", "status", "responseNote", "dueDate"],
      "notifications": ["title", "message", "type"],
    };

    if (!allowedFields[target]?.includes(field)) return err(res, "Field not editable: " + field, 403);
    const updatePayload: any = {};
    updatePayload[field] = value;

    if (target === "work-orders") {
      updatePayload.updatedAt = new Date();
      const [row] = await db.update(workOrders).set(updatePayload).where(eq(workOrders.woId, recordId)).returning();
      return row ? json(res, row) : err(res, "Not found", 404);
    }
    if (target === "machines") {
      const [row] = await db.update(machines).set(updatePayload).where(eq(machines.id, parseInt(recordId))).returning();
      return row ? json(res, row) : err(res, "Not found", 404);
    }
    if (target === "pm-schedule") {
      const [row] = await db.update(pmSchedule).set(updatePayload).where(eq(pmSchedule.id, parseInt(recordId))).returning();
      return row ? json(res, row) : err(res, "Not found", 404);
    }
    if (target === "daily-scheduler") {
      const [row] = await db.update(dailyScheduler).set(updatePayload).where(eq(dailyScheduler.id, parseInt(recordId))).returning();
      return row ? json(res, row) : err(res, "Not found", 404);
    }
    if (target === "shift-logs") {
      const [row] = await db.update(shiftLogs).set(updatePayload).where(eq(shiftLogs.id, parseInt(recordId))).returning();
      return row ? json(res, row) : err(res, "Not found", 404);
    }
    if (target === "escalations") {
      const [row] = await db.update(escalations).set(updatePayload).where(eq(escalations.id, parseInt(recordId))).returning();
      return row ? json(res, row) : err(res, "Not found", 404);
    }
    if (target === "notifications") {
      const [row] = await db.update(notifications).set(updatePayload).where(eq(notifications.id, parseInt(recordId))).returning();
      return row ? json(res, row) : err(res, "Not found", 404);
    }
    err(res, "Unknown resource: " + target, 400);
  } catch (e: any) { err(res, e.message, 500); }
});

// ────────────────────────────────────────
// SEED DATA
// ────────────────────────────────────────

app.post("/api/seed", async (req, res) => {
  try {
    const body = req.body;
    let inserted = { workOrders: 0, pmSchedule: 0, machines: 0, dailyScheduler: 0 };

    if (body.workOrders?.length) {
      for (const wo of body.workOrders) {
        try {
          await db.insert(workOrders).values({
            woId: wo["WO ID"] || wo.woId,
            date: wo.Date || wo.date,
            startTime: wo.Start || wo.startTime,
            endTime: wo.End || wo.endTime,
            priority: wo.Priority || wo.priority || "Normal",
            category: wo.Category || wo.category,
            machineArea: wo["Machine / Area"] || wo.machineArea,
            taskScope: wo["Task / Scope"] || wo.taskScope,
            status: wo.Status || wo.status || "Planned",
            productionImpact: wo["Production Impact"] || wo.productionImpact || "No",
            followUp: wo["Follow-Up"] || wo.followUp || null,
            completedDate: wo["Completed Date"] || wo.completedDate || null,
            communication: wo["Communication + Closeout"] || wo.communication || "Pre-work notice + completion notice required",
            escalated: false,
          });
          inserted.workOrders++;
        } catch { /* skip duplicates */ }
      }
    }

    if (body.pmSchedule?.length) {
      for (const pm of body.pmSchedule) {
        await db.insert(pmSchedule).values({
          machine: pm.Machine || pm.machine,
          frequency: pm.Frequency || pm.frequency,
          scheduledWeek: pm["Scheduled Week"] || pm.scheduledWeek || "",
          pmTask: pm["PM Task"] || pm.pmTask,
          status: pm.Status || pm.status || "Current",
          nextDue: pm["Next Due"] || pm.nextDue || "",
          requiresDowntime: pm["Requires Downtime"] || pm.requiresDowntime || "No",
          notes: pm.Notes || pm.notes || null,
        });
        inserted.pmSchedule++;
      }
    }

    if (body.machines?.length) {
      for (const m of body.machines) {
        await db.insert(machines).values({
          manufacturer: m.Manufacturer || m.manufacturer,
          model: m.Model || m.model,
          year: m.Year || m.year || "",
          machineType: m["Machine Type"] || m.machineType || "",
          serialNumber: m["Serial Number"] || m.serialNumber || "",
          tier: m.Tier || m.tier || "",
          status: m.Status || m.status || "Running",
          notes: m.Notes || m.notes || null,
        });
        inserted.machines++;
      }
    }

    if (body.dailyScheduler?.length) {
      for (const ds of body.dailyScheduler) {
        await db.insert(dailyScheduler).values({
          date: ds.Date || ds.date,
          timeBlock: ds["Time Block"] || ds.timeBlock || "",
          machineArea: ds["Machine / Area"] || ds.machineArea || "",
          scheduledWork: ds["Scheduled Work"] || ds.scheduledWork || "",
          priority: ds.Priority || ds.priority || "Normal",
          productionImpact: ds["Production Impact"] || ds.productionImpact || "No",
          preWorkMessage: ds["Pre-Work Teams Message"] || ds.preWorkMessage || "",
          completionMessage: ds["Completion Message"] || ds.completionMessage || "",
          status: ds.Status || ds.status || "Planned",
        });
        inserted.dailyScheduler++;
      }
    }

    const existingAdmin = await db.select().from(appUsers).where(eq(appUsers.email, ADMIN_EMAIL));
    if (!existingAdmin.length) {
      const pwH = await hashPw("Graceffo1990!");
      await db.insert(appUsers).values({
        email: ADMIN_EMAIL, displayName: "Jay Graceffo",
        passwordHash: pwH, role: "admin", firstLoginDone: true,
      });
    }

    json(res, { success: true, inserted });
  } catch (e: any) { err(res, e.message, 500); }
});

// ────────────────────────────────────────
// DATA EXPORT
// ────────────────────────────────────────

app.get("/api/export", async (req, res) => {
  try {
    const tables = (req.query.tables as string || "").split(",").filter(Boolean);
    const allTableNames = [
      "work_orders", "pm_schedule", "machines", "daily_scheduler",
      "maintenance_updates", "notifications", "escalations", "app_users",
      "messages", "shift_logs", "site_content", "content_versions",
    ];
    const tablesToExport = tables.length ? tables.filter(t => allTableNames.includes(t)) : allTableNames;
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
        case "app_users":
          exportData.tables[table] = await db.select({
            id: appUsers.id, email: appUsers.email, displayName: appUsers.displayName,
            role: appUsers.role, firstLoginDone: appUsers.firstLoginDone,
            selectedMachine: appUsers.selectedMachine, createdAt: appUsers.createdAt,
          }).from(appUsers);
          break;
        case "messages": exportData.tables[table] = await db.select().from(messages); break;
        case "shift_logs": exportData.tables[table] = await db.select().from(shiftLogs); break;
        case "site_content": exportData.tables[table] = await db.select().from(siteContent); break;
        case "content_versions": exportData.tables[table] = await db.select().from(contentVersions); break;
      }
    }
    json(res, exportData);
  } catch (e: any) { err(res, e.message, 500); }
});

// ────────────────────────────────────────
// DUPLICATE DETECTION
// ────────────────────────────────────────

app.get("/api/duplicates", async (req, res) => {
  try {
    const target = req.query.resource as string || "";
    if (target === "work-orders") {
      const rows = await db.select().from(workOrders).orderBy(asc(workOrders.woId));
      const dupes: any[] = [];
      for (let i = 0; i < rows.length; i++) {
        for (let j = i + 1; j < rows.length; j++) {
          const a = rows[i], b = rows[j];
          if (a.machineArea === b.machineArea && a.taskScope === b.taskScope && a.date === b.date) {
            dupes.push({ ids: [a.woId, b.woId], machine: a.machineArea, task: a.taskScope, date: a.date, reason: "Same machine, task, and date" });
          } else if (a.machineArea === b.machineArea && a.taskScope === b.taskScope && a.status === b.status) {
            dupes.push({ ids: [a.woId, b.woId], machine: a.machineArea, task: a.taskScope, reason: "Same machine, task, and status" });
          }
        }
      }
      return json(res, { resource: target, count: dupes.length, duplicates: dupes });
    }
    if (target === "machines") {
      const rows = await db.select().from(machines).orderBy(asc(machines.manufacturer));
      const dupes: any[] = [];
      for (let i = 0; i < rows.length; i++) {
        for (let j = i + 1; j < rows.length; j++) {
          if (rows[i].manufacturer === rows[j].manufacturer && rows[i].model === rows[j].model) {
            dupes.push({ ids: [rows[i].id, rows[j].id], machine: `${rows[i].manufacturer} ${rows[i].model}`, reason: "Same manufacturer and model" });
          }
        }
      }
      return json(res, { resource: target, count: dupes.length, duplicates: dupes });
    }
    if (target === "pm-schedule") {
      const rows = await db.select().from(pmSchedule).orderBy(asc(pmSchedule.machine));
      const dupes: any[] = [];
      for (let i = 0; i < rows.length; i++) {
        for (let j = i + 1; j < rows.length; j++) {
          if (rows[i].machine === rows[j].machine && rows[i].pmTask === rows[j].pmTask && rows[i].frequency === rows[j].frequency) {
            dupes.push({ ids: [rows[i].id, rows[j].id], machine: rows[i].machine, task: rows[i].pmTask, reason: "Same machine, task, and frequency" });
          }
        }
      }
      return json(res, { resource: target, count: dupes.length, duplicates: dupes });
    }
    err(res, "Specify resource: work-orders, machines, or pm-schedule");
  } catch (e: any) { err(res, e.message, 500); }
});

// ────────────────────────────────────────
// BULK DELETE
// ────────────────────────────────────────

app.post("/api/bulk-delete", async (req, res) => {
  try {
    const body = req.body;
    const target = body.resource;
    const ids: string[] = body.ids || [];
    if (!target || !ids.length) return err(res, "resource and ids required");
    let deleted = 0;
    for (const id of ids) {
      if (target === "work-orders") { await db.delete(workOrders).where(eq(workOrders.woId, id)); deleted++; }
      else if (target === "machines") { await db.delete(machines).where(eq(machines.id, parseInt(id))); deleted++; }
      else if (target === "pm-schedule") { await db.delete(pmSchedule).where(eq(pmSchedule.id, parseInt(id))); deleted++; }
      else if (target === "daily-scheduler") { await db.delete(dailyScheduler).where(eq(dailyScheduler.id, parseInt(id))); deleted++; }
      else if (target === "notifications") { await db.delete(notifications).where(eq(notifications.id, parseInt(id))); deleted++; }
    }
    json(res, { success: true, deleted });
  } catch (e: any) { err(res, e.message, 500); }
});

// ────────────────────────────────────────
// AI CHAT (ported from ai-chat.mts)
// ────────────────────────────────────────

app.post("/api/ai-chat", async (req, res) => {
  try {
    const { message, role, context: userContext, history } = req.body;
    if (!message) return err(res, "Message is required");

    if (!process.env.ANTHROPIC_API_KEY) {
      return json(res, { reply: "AI chat is not configured. Set the ANTHROPIC_API_KEY environment variable." });
    }

    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const isAdminUser = role === "admin";

    const systemPrompt = buildAiSystemPrompt(isAdminUser, role, userContext);
    const adminTools = buildAdminTools();

    const chatMessages: Anthropic.MessageParam[] = [];
    if (history && Array.isArray(history)) {
      for (const h of history.slice(-20)) {
        if (h.role === "user") chatMessages.push({ role: "user", content: h.content });
        else if (h.role === "assistant") chatMessages.push({ role: "assistant", content: h.content });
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
        const result = await executeAiTool(toolUse.name, toolUse.input);
        results.push({ type: "tool_result", tool_use_id: toolUse.id, content: result });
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
    }

    const text = response.content
      .filter((b: any) => b.type === "text")
      .map((b: any) => b.text)
      .join("");

    const actionsPerformed = toolResults
      .filter(t => t.output?.success)
      .map(t => t.tool);

    json(res, {
      reply: text,
      actions: actionsPerformed,
      toolResults: isAdminUser ? toolResults : undefined,
    });
  } catch (error: any) {
    console.error("AI Chat Error:", error);
    json(res, { reply: "I'm currently unavailable. Please try again in a moment." });
  }
});

// ────────────────────────────────────────
// SPA FALLBACK
// ────────────────────────────────────────

app.get("/{*splat}", (req, res) => {
  if (req.path.startsWith("/api/")) return res.status(404).json({ error: "Not found" });
  res.sendFile(path.join(__dirname, "index.html"));
});

// ────────────────────────────────────────
// START
// ────────────────────────────────────────

async function initDb() {
  await pool.query("select 1");
  console.log("Database connection verified.");
}

initDb().then(() => {
  app.listen(PORT, () => {
    console.log(`HMM Maintenance Ops running at http://localhost:${PORT}`);
  });
}).catch((e) => {
  console.error("Failed to initialize database:", e);
  process.exit(1);
});

// ────────────────────────────────────────
// AI TOOL DEFINITIONS & EXECUTION
// (Ported from ai-chat.mts)
// ────────────────────────────────────────

function buildAdminTools(): Anthropic.Tool[] {
  return [
    { name: "get_work_orders", description: "Retrieve work orders. Can filter by status, priority, or search term.", input_schema: { type: "object" as const, properties: { status: { type: "string" }, priority: { type: "string" }, search: { type: "string" } }, required: [] } },
    { name: "update_work_order", description: "Update a work order's fields", input_schema: { type: "object" as const, properties: { woId: { type: "string" }, updates: { type: "object" } }, required: ["woId", "updates"] } },
    { name: "delete_work_order", description: "Delete a work order by WO ID", input_schema: { type: "object" as const, properties: { woId: { type: "string" } }, required: ["woId"] } },
    { name: "get_machines", description: "Get the list of machines/equipment", input_schema: { type: "object" as const, properties: { search: { type: "string" } }, required: [] } },
    { name: "update_machine", description: "Update a machine record", input_schema: { type: "object" as const, properties: { id: { type: "number" }, updates: { type: "object" } }, required: ["id", "updates"] } },
    { name: "get_pm_schedule", description: "Get preventive maintenance schedule", input_schema: { type: "object" as const, properties: { machine: { type: "string" } }, required: [] } },
    { name: "update_pm_entry", description: "Update a PM schedule entry", input_schema: { type: "object" as const, properties: { id: { type: "number" }, updates: { type: "object" } }, required: ["id", "updates"] } },
    { name: "delete_pm_entry", description: "Delete a PM schedule entry", input_schema: { type: "object" as const, properties: { id: { type: "number" } }, required: ["id"] } },
    { name: "get_metrics", description: "Get KPI metrics and dashboard data", input_schema: { type: "object" as const, properties: {}, required: [] } },
    { name: "update_site_content", description: "Update editable text content on any page", input_schema: { type: "object" as const, properties: { contentKey: { type: "string" }, contentValue: { type: "string" } }, required: ["contentKey", "contentValue"] } },
    { name: "get_site_content", description: "Get all editable site content", input_schema: { type: "object" as const, properties: {}, required: [] } },
    { name: "get_notifications", description: "Get notifications", input_schema: { type: "object" as const, properties: { unreadOnly: { type: "boolean" } }, required: [] } },
    { name: "clear_notifications", description: "Mark all notifications as read", input_schema: { type: "object" as const, properties: {}, required: [] } },
    { name: "get_escalations", description: "Get escalation queue entries", input_schema: { type: "object" as const, properties: { status: { type: "string" } }, required: [] } },
    { name: "update_escalation", description: "Update an escalation", input_schema: { type: "object" as const, properties: { id: { type: "number" }, updates: { type: "object" } }, required: ["id", "updates"] } },
    { name: "get_users", description: "Get all registered users", input_schema: { type: "object" as const, properties: {}, required: [] } },
    { name: "update_user_role", description: "Change a user's role", input_schema: { type: "object" as const, properties: { email: { type: "string" }, role: { type: "string", enum: ["employee", "management", "admin"] } }, required: ["email", "role"] } },
    { name: "delete_user", description: "Delete a user account", input_schema: { type: "object" as const, properties: { email: { type: "string" } }, required: ["email"] } },
    { name: "send_message", description: "Send an internal message to a user", input_schema: { type: "object" as const, properties: { toEmail: { type: "string" }, subject: { type: "string" }, body: { type: "string" } }, required: ["toEmail", "subject", "body"] } },
    { name: "find_duplicates", description: "Scan for duplicate entries", input_schema: { type: "object" as const, properties: { resource: { type: "string", enum: ["work-orders", "machines", "pm-schedule"] } }, required: ["resource"] } },
    { name: "bulk_delete", description: "Delete multiple records", input_schema: { type: "object" as const, properties: { resource: { type: "string" }, ids: { type: "array", items: { type: "string" } } }, required: ["resource", "ids"] } },
    { name: "get_daily_scheduler", description: "Get daily scheduler entries", input_schema: { type: "object" as const, properties: { date: { type: "string" } }, required: [] } },
    { name: "get_shift_logs", description: "Get shift log entries", input_schema: { type: "object" as const, properties: { date: { type: "string" } }, required: [] } },
    { name: "get_content_versions", description: "Get content version history", input_schema: { type: "object" as const, properties: { key: { type: "string" } }, required: [] } },
    { name: "revert_content", description: "Revert content to a previous version", input_schema: { type: "object" as const, properties: { versionId: { type: "number" } }, required: ["versionId"] } },
    { name: "create_work_order", description: "Create a new work order", input_schema: { type: "object" as const, properties: { machineArea: { type: "string" }, taskScope: { type: "string" }, priority: { type: "string", enum: ["Normal", "High", "Critical"] }, category: { type: "string" }, date: { type: "string" }, employeeName: { type: "string" } }, required: ["machineArea", "taskScope"] } },
    { name: "create_notification", description: "Create a system notification", input_schema: { type: "object" as const, properties: { title: { type: "string" }, message: { type: "string" }, type: { type: "string", enum: ["info", "warning", "critical", "success"] }, targetRole: { type: "string", enum: ["all", "employee", "management", "admin"] } }, required: ["title", "message"] } },
    { name: "create_machine", description: "Create a new machine record", input_schema: { type: "object" as const, properties: { manufacturer: { type: "string" }, model: { type: "string" }, year: { type: "string" }, machineType: { type: "string" }, serialNumber: { type: "string" }, tier: { type: "string" }, status: { type: "string" }, notes: { type: "string" } }, required: ["manufacturer", "model"] } },
    { name: "delete_machine", description: "Delete a machine record", input_schema: { type: "object" as const, properties: { id: { type: "number" } }, required: ["id"] } },
    { name: "create_pm_entry", description: "Create a PM schedule entry", input_schema: { type: "object" as const, properties: { machine: { type: "string" }, frequency: { type: "string" }, scheduledWeek: { type: "string" }, pmTask: { type: "string" }, status: { type: "string" }, nextDue: { type: "string" }, requiresDowntime: { type: "string" }, notes: { type: "string" } }, required: ["machine", "frequency", "pmTask"] } },
    { name: "create_escalation", description: "Create an escalation", input_schema: { type: "object" as const, properties: { woId: { type: "string" }, reason: { type: "string" }, priority: { type: "string", enum: ["Normal", "High", "Critical"] }, dueDate: { type: "string" } }, required: ["woId", "reason"] } },
    { name: "delete_escalation", description: "Delete an escalation", input_schema: { type: "object" as const, properties: { id: { type: "number" } }, required: ["id"] } },
    { name: "create_shift_log", description: "Create a shift log entry", input_schema: { type: "object" as const, properties: { logDate: { type: "string" }, shift: { type: "string" }, employeeName: { type: "string" }, employeeEmail: { type: "string" }, machine: { type: "string" }, notes: { type: "string" }, startTime: { type: "string" }, endTime: { type: "string" } }, required: ["employeeName"] } },
    { name: "update_shift_log", description: "Update a shift log", input_schema: { type: "object" as const, properties: { id: { type: "number" }, updates: { type: "object" } }, required: ["id", "updates"] } },
    { name: "delete_shift_log", description: "Delete a shift log", input_schema: { type: "object" as const, properties: { id: { type: "number" } }, required: ["id"] } },
    { name: "create_daily_schedule", description: "Create a daily schedule entry", input_schema: { type: "object" as const, properties: { date: { type: "string" }, timeBlock: { type: "string" }, machineArea: { type: "string" }, scheduledWork: { type: "string" }, priority: { type: "string" }, productionImpact: { type: "string" }, status: { type: "string" } }, required: ["date", "scheduledWork"] } },
    { name: "update_daily_schedule", description: "Update a daily schedule entry", input_schema: { type: "object" as const, properties: { id: { type: "number" }, updates: { type: "object" } }, required: ["id", "updates"] } },
    { name: "delete_daily_schedule", description: "Delete a daily schedule entry", input_schema: { type: "object" as const, properties: { id: { type: "number" } }, required: ["id"] } },
    { name: "get_maintenance_updates", description: "Get maintenance updates", input_schema: { type: "object" as const, properties: { woId: { type: "string" } }, required: [] } },
    { name: "create_maintenance_update", description: "Create a maintenance update", input_schema: { type: "object" as const, properties: { woId: { type: "string" }, technician: { type: "string" }, status: { type: "string" }, workPerformed: { type: "string" }, partsUsed: { type: "string" }, downtimeMinutes: { type: "number" }, safetyConcern: { type: "string" }, followUpRequired: { type: "string" }, nextDueDate: { type: "string" } }, required: ["woId"] } },
    { name: "get_messages", description: "Get messages/inbox items", input_schema: { type: "object" as const, properties: { email: { type: "string" }, folder: { type: "string", enum: ["inbox", "sent"] } }, required: [] } },
    { name: "delete_message", description: "Delete a message", input_schema: { type: "object" as const, properties: { id: { type: "number" } }, required: ["id"] } },
    { name: "broadcast_message", description: "Broadcast a message to all or role-specific users", input_schema: { type: "object" as const, properties: { subject: { type: "string" }, body: { type: "string" }, targetRole: { type: "string", enum: ["all", "employee", "management", "admin"] } }, required: ["subject", "body"] } },
    { name: "get_system_summary", description: "Get comprehensive system overview", input_schema: { type: "object" as const, properties: {}, required: [] } },
    { name: "search_all", description: "Search across ALL entities", input_schema: { type: "object" as const, properties: { query: { type: "string" } }, required: ["query"] } },
    { name: "get_overdue_items", description: "Find all overdue and at-risk items", input_schema: { type: "object" as const, properties: {}, required: [] } },
    { name: "bulk_update", description: "Update multiple records at once", input_schema: { type: "object" as const, properties: { resource: { type: "string" }, ids: { type: "array", items: { type: "string" } }, updates: { type: "object" } }, required: ["resource", "ids", "updates"] } },
    { name: "get_activity_log", description: "Get recent system activity", input_schema: { type: "object" as const, properties: { hours: { type: "number" } }, required: [] } },
    { name: "run_analytics", description: "Run advanced analytics", input_schema: { type: "object" as const, properties: { type: { type: "string", enum: ["completion_trends", "downtime_analysis", "priority_distribution", "escalation_performance", "employee_workload", "machine_status", "pm_compliance"] } }, required: ["type"] } },
    { name: "create_user", description: "Create a new user account", input_schema: { type: "object" as const, properties: { email: { type: "string" }, displayName: { type: "string" }, password: { type: "string" }, role: { type: "string", enum: ["employee", "management", "admin"] } }, required: ["email", "displayName", "password"] } },
    { name: "get_database_schema", description: "View the complete database schema", input_schema: { type: "object" as const, properties: {}, required: [] } },
    { name: "execute_read_query", description: "Execute a read-only SQL SELECT query", input_schema: { type: "object" as const, properties: { query: { type: "string" } }, required: ["query"] } },
    { name: "export_all_data", description: "Export all data as JSON", input_schema: { type: "object" as const, properties: { tables: { type: "array", items: { type: "string" } } }, required: [] } },
    { name: "get_system_diagnostics", description: "Run system diagnostics", input_schema: { type: "object" as const, properties: {}, required: [] } },
  ];
}

function buildAiSystemPrompt(isAdmin: boolean, role?: string, userContext?: string): string {
  return `You are the HMM Maintenance Operations AI Agent — a powerful, autonomous administrative assistant embedded in a production CMMS dashboard. You have full authority to execute operations, analyze data, and manage every aspect of the system.

Your capabilities:
- Answer questions about operations, KPIs, and maintenance best practices
- Help interpret dashboard data and metrics
- Guide users on application features

${isAdmin ? `ADMIN MODE ACTIVE — FULL SYSTEM AUTHORITY

You have complete control over this maintenance operations system. You are an autonomous agent with the ability to read, create, update, and delete ANY data in the system. You should take action immediately when asked — never just describe what could be done.

CORE CAPABILITIES:
1. WORK ORDER MANAGEMENT — Full CRUD
2. MACHINE/EQUIPMENT MANAGEMENT — Full CRUD
3. PM SCHEDULE MANAGEMENT — Full CRUD
4. ESCALATION MANAGEMENT — Full CRUD
5. USER MANAGEMENT — Create, update roles, delete
6. MESSAGING & COMMUNICATION — Send, broadcast
7. NOTIFICATION SYSTEM — Create, clear, manage
8. DAILY SCHEDULER — Full CRUD
9. SHIFT LOG MANAGEMENT — Full CRUD
10. MAINTENANCE UPDATES — Create and view
11. SITE CONTENT EDITING — Edit with versioning
12. CONTENT VERSIONING — History and rollback
13. DUPLICATE DETECTION — Scan and remove
14. BULK OPERATIONS — Bulk update/delete

DEVELOPER TOOLS:
15. DATABASE SCHEMA — Inspect schema
16. RAW SQL QUERIES — Read-only SELECT queries
17. DATA EXPORT — Export table data as JSON
18. SYSTEM DIAGNOSTICS — Health checks

ANALYTICS & INTELLIGENCE:
19. SYSTEM SUMMARY — Overview at a glance
20. GLOBAL SEARCH — Search across all entities
21. OVERDUE ITEM DETECTION — Find all overdue items
22. ACTIVITY LOG — Recent system activity
23. ADVANCED ANALYTICS — Completion trends, downtime, priorities, escalations, workload, machines, PM compliance
24. KPI METRICS — Real-time dashboard data

RULES:
- When asked to do something, USE YOUR TOOLS immediately.
- Chain multiple tools for complex operations.
- For bulk changes, use bulk_update or bulk_delete.
- All content edits are automatically versioned.

The primary admin is ${ADMIN_EMAIL} — this account cannot be deleted or demoted.` : ""}

The user's role is: ${role || "employee"}
${userContext ? `Additional context: ${userContext}` : ""}

Keep responses concise but thorough. When you execute actions, confirm what you did with specifics.`;
}

async function executeAiTool(name: string, input: any): Promise<string> {
  try {
    switch (name) {
      case "get_work_orders": {
        let query = db.select().from(workOrders).orderBy(desc(workOrders.createdAt)).$dynamic();
        const conditions: any[] = [];
        if (input.search) conditions.push(or(ilike(workOrders.woId, `%${input.search}%`), ilike(workOrders.machineArea, `%${input.search}%`), ilike(workOrders.taskScope, `%${input.search}%`), ilike(workOrders.category, `%${input.search}%`)));
        if (input.status) conditions.push(eq(workOrders.status, input.status));
        if (input.priority) conditions.push(eq(workOrders.priority, input.priority));
        if (conditions.length) query = query.where(and(...conditions));
        const rows = await query;
        return JSON.stringify({ count: rows.length, workOrders: rows.slice(0, 50) });
      }
      case "update_work_order": {
        const updates: any = { ...input.updates, updatedAt: new Date() };
        if (/complete|done/i.test(updates.status || "")) updates.completedDate = new Date().toISOString().slice(0, 10);
        const [row] = await db.update(workOrders).set(updates).where(eq(workOrders.woId, input.woId)).returning();
        return row ? JSON.stringify({ success: true, workOrder: row }) : JSON.stringify({ error: "Not found" });
      }
      case "delete_work_order": {
        await db.delete(workOrders).where(eq(workOrders.woId, input.woId));
        return JSON.stringify({ success: true, deleted: input.woId });
      }
      case "get_machines": {
        let query = db.select().from(machines).orderBy(asc(machines.manufacturer)).$dynamic();
        if (input.search) query = query.where(or(ilike(machines.manufacturer, `%${input.search}%`), ilike(machines.model, `%${input.search}%`), ilike(machines.machineType, `%${input.search}%`)));
        const rows = await query;
        return JSON.stringify({ count: rows.length, machines: rows });
      }
      case "update_machine": {
        const [row] = await db.update(machines).set(input.updates).where(eq(machines.id, input.id)).returning();
        return row ? JSON.stringify({ success: true, machine: row }) : JSON.stringify({ error: "Not found" });
      }
      case "get_pm_schedule": {
        let query = db.select().from(pmSchedule).orderBy(asc(pmSchedule.nextDue)).$dynamic();
        if (input.machine) query = query.where(ilike(pmSchedule.machine, `%${input.machine}%`));
        const rows = await query;
        return JSON.stringify({ count: rows.length, pmSchedule: rows });
      }
      case "update_pm_entry": {
        const [row] = await db.update(pmSchedule).set(input.updates).where(eq(pmSchedule.id, input.id)).returning();
        return row ? JSON.stringify({ success: true, entry: row }) : JSON.stringify({ error: "Not found" });
      }
      case "delete_pm_entry": {
        await db.delete(pmSchedule).where(eq(pmSchedule.id, input.id));
        return JSON.stringify({ success: true, deleted: input.id });
      }
      case "get_metrics": {
        const allWo = await db.select().from(workOrders);
        const allPm = await db.select().from(pmSchedule);
        const allMach = await db.select().from(machines);
        const allUpdates = await db.select().from(maintenanceUpdates);
        const allEsc = await db.select().from(escalations);
        const open = allWo.filter(r => !/done|complete|closed/i.test(r.status || "")).length;
        const complete = allWo.length - open;
        const totalDowntime = allUpdates.reduce((s, u) => s + (u.downtimeMinutes || 0), 0);
        return JSON.stringify({ totalOrders: allWo.length, open, complete, completionRate: Math.round(complete / Math.max(allWo.length, 1) * 100), highCritical: allWo.filter(r => /high|critical/i.test(r.priority || "")).length, totalPM: allPm.length, totalMachines: allMach.length, totalDowntimeMinutes: totalDowntime, openEscalations: allEsc.filter(e => e.status === "Open").length, totalEscalations: allEsc.length });
      }
      case "update_site_content": {
        const key = input.contentKey;
        const existing = await db.select().from(siteContent).where(eq(siteContent.contentKey, key));
        if (existing.length) {
          await db.insert(contentVersions).values({ contentKey: key, contentValue: existing[0].contentValue, changedBy: ADMIN_EMAIL, changeSource: "ai" });
          const [row] = await db.update(siteContent).set({ contentValue: input.contentValue, updatedBy: ADMIN_EMAIL, updatedAt: new Date() }).where(eq(siteContent.contentKey, key)).returning();
          return JSON.stringify({ success: true, updated: row });
        }
        const [row] = await db.insert(siteContent).values({ contentKey: key, contentValue: input.contentValue, updatedBy: ADMIN_EMAIL }).returning();
        return JSON.stringify({ success: true, created: row });
      }
      case "get_site_content": {
        const rows = await db.select().from(siteContent).orderBy(asc(siteContent.contentKey));
        return JSON.stringify({ count: rows.length, content: rows });
      }
      case "get_notifications": {
        let query = db.select().from(notifications).orderBy(desc(notifications.createdAt)).$dynamic();
        if (input.unreadOnly) query = query.where(eq(notifications.read, false));
        return JSON.stringify({ count: (await query).length, notifications: (await query).slice(0, 30) });
      }
      case "clear_notifications": {
        await db.update(notifications).set({ read: true }).where(eq(notifications.read, false));
        return JSON.stringify({ success: true });
      }
      case "get_escalations": {
        let query = db.select().from(escalations).orderBy(desc(escalations.createdAt)).$dynamic();
        if (input.status) query = query.where(eq(escalations.status, input.status));
        const rows = await query;
        return JSON.stringify({ count: rows.length, escalations: rows });
      }
      case "update_escalation": {
        const updates: any = { ...input.updates };
        if (updates.status === "Resolved" || updates.status === "Acknowledged") updates.respondedAt = new Date();
        const [row] = await db.update(escalations).set(updates).where(eq(escalations.id, input.id)).returning();
        return row ? JSON.stringify({ success: true, escalation: row }) : JSON.stringify({ error: "Not found" });
      }
      case "get_users": {
        const rows = await db.select({ id: appUsers.id, email: appUsers.email, displayName: appUsers.displayName, role: appUsers.role, selectedMachine: appUsers.selectedMachine, firstLoginDone: appUsers.firstLoginDone }).from(appUsers).orderBy(asc(appUsers.displayName));
        return JSON.stringify({ count: rows.length, users: rows });
      }
      case "update_user_role": {
        if (input.email.toLowerCase() === ADMIN_EMAIL) return JSON.stringify({ error: "Cannot change primary admin's role" });
        const [row] = await db.update(appUsers).set({ role: input.role, updatedAt: new Date() }).where(eq(appUsers.email, input.email.toLowerCase())).returning();
        return row ? JSON.stringify({ success: true, user: { email: row.email, role: row.role } }) : JSON.stringify({ error: "Not found" });
      }
      case "delete_user": {
        if (input.email.toLowerCase() === ADMIN_EMAIL) return JSON.stringify({ error: "Cannot delete primary admin" });
        await db.delete(appUsers).where(eq(appUsers.email, input.email.toLowerCase()));
        return JSON.stringify({ success: true, deleted: input.email });
      }
      case "send_message": {
        const [msg] = await db.insert(messages).values({ fromEmail: ADMIN_EMAIL, fromName: "Admin AI", toEmail: input.toEmail, subject: input.subject, body: input.body, messageType: "message" }).returning();
        return JSON.stringify({ success: true, messageId: msg.id });
      }
      case "find_duplicates": {
        if (input.resource === "work-orders") {
          const rows = await db.select().from(workOrders).orderBy(asc(workOrders.woId));
          const dupes: any[] = [];
          for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
            const a = rows[i], b = rows[j];
            if (a.machineArea === b.machineArea && a.taskScope === b.taskScope && a.date === b.date) dupes.push({ pair: [a.woId, b.woId], reason: "Same machine, task, date" });
            else if (a.machineArea === b.machineArea && a.taskScope === b.taskScope && a.status === b.status) dupes.push({ pair: [a.woId, b.woId], reason: "Same machine, task, status" });
          }
          return JSON.stringify({ count: dupes.length, duplicates: dupes.slice(0, 20) });
        }
        if (input.resource === "machines") {
          const rows = await db.select().from(machines).orderBy(asc(machines.manufacturer));
          const dupes: any[] = [];
          for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
            if (rows[i].manufacturer === rows[j].manufacturer && rows[i].model === rows[j].model) dupes.push({ pair: [rows[i].id, rows[j].id], reason: "Same manufacturer+model" });
          }
          return JSON.stringify({ count: dupes.length, duplicates: dupes });
        }
        if (input.resource === "pm-schedule") {
          const rows = await db.select().from(pmSchedule).orderBy(asc(pmSchedule.machine));
          const dupes: any[] = [];
          for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
            if (rows[i].machine === rows[j].machine && rows[i].pmTask === rows[j].pmTask && rows[i].frequency === rows[j].frequency) dupes.push({ pair: [rows[i].id, rows[j].id], reason: "Same machine, task, frequency" });
          }
          return JSON.stringify({ count: dupes.length, duplicates: dupes });
        }
        return JSON.stringify({ error: "Unknown resource" });
      }
      case "bulk_delete": {
        let deleted = 0;
        for (const id of input.ids) {
          if (input.resource === "work-orders") await db.delete(workOrders).where(eq(workOrders.woId, id));
          else if (input.resource === "machines") await db.delete(machines).where(eq(machines.id, parseInt(id)));
          else if (input.resource === "pm-schedule") await db.delete(pmSchedule).where(eq(pmSchedule.id, parseInt(id)));
          else if (input.resource === "daily-scheduler") await db.delete(dailyScheduler).where(eq(dailyScheduler.id, parseInt(id)));
          else if (input.resource === "notifications") await db.delete(notifications).where(eq(notifications.id, parseInt(id)));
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
          await db.insert(contentVersions).values({ contentKey: version.contentKey, contentValue: existing[0].contentValue, changedBy: ADMIN_EMAIL, changeSource: "ai-revert" });
          const [row] = await db.update(siteContent).set({ contentValue: version.contentValue, updatedBy: ADMIN_EMAIL, updatedAt: new Date() }).where(eq(siteContent.contentKey, version.contentKey)).returning();
          return JSON.stringify({ success: true, reverted: row });
        }
        return JSON.stringify({ error: "Content key not found" });
      }
      case "create_work_order": {
        const maxResult = await db.select({ maxId: sql<string>`MAX(wo_id)` }).from(workOrders);
        let nextNum = 1;
        if (maxResult[0]?.maxId) { const m = maxResult[0].maxId.match(/WO-0*(\d+)/); if (m) nextNum = parseInt(m[1]) + 1; }
        const woId = "WO-" + String(nextNum).padStart(3, "0");
        const [row] = await db.insert(workOrders).values({ woId, date: input.date || new Date().toISOString().slice(0, 10), priority: input.priority || "Normal", category: input.category || "Maintenance", machineArea: input.machineArea || "", taskScope: input.taskScope || "", status: "Submitted", employeeName: input.employeeName || "Admin AI", communication: "Pre-work notice + completion notice required" }).returning();
        return JSON.stringify({ success: true, workOrder: row });
      }
      case "create_notification": {
        const [notif] = await db.insert(notifications).values({ title: input.title, message: input.message, type: input.type || "info", targetRole: input.targetRole || "all" }).returning();
        return JSON.stringify({ success: true, notification: notif });
      }
      case "create_machine": {
        const [row] = await db.insert(machines).values({ manufacturer: input.manufacturer, model: input.model, year: input.year || null, machineType: input.machineType || null, serialNumber: input.serialNumber || null, tier: input.tier || null, status: input.status || "Running", notes: input.notes || null }).returning();
        return JSON.stringify({ success: true, machine: row });
      }
      case "delete_machine": {
        await db.delete(machines).where(eq(machines.id, input.id));
        return JSON.stringify({ success: true, deleted: input.id });
      }
      case "create_pm_entry": {
        const [row] = await db.insert(pmSchedule).values({ machine: input.machine, frequency: input.frequency, scheduledWeek: input.scheduledWeek || "", pmTask: input.pmTask, status: input.status || "Current", nextDue: input.nextDue || "", requiresDowntime: input.requiresDowntime || "No", notes: input.notes || null }).returning();
        return JSON.stringify({ success: true, pmEntry: row });
      }
      case "create_escalation": {
        const [row] = await db.insert(escalations).values({ woId: input.woId, reason: input.reason, priority: input.priority || "High", status: "Open", dueDate: input.dueDate || null }).returning();
        return JSON.stringify({ success: true, escalation: row });
      }
      case "delete_escalation": {
        await db.delete(escalations).where(eq(escalations.id, input.id));
        return JSON.stringify({ success: true, deleted: input.id });
      }
      case "create_shift_log": {
        const [row] = await db.insert(shiftLogs).values({ logDate: input.logDate || new Date().toISOString().slice(0, 10), shift: input.shift || "Day", employeeName: input.employeeName, employeeEmail: input.employeeEmail || "", machine: input.machine || "", notes: input.notes || "", startTime: input.startTime || "", endTime: input.endTime || "", status: "Active" }).returning();
        return JSON.stringify({ success: true, shiftLog: row });
      }
      case "update_shift_log": {
        const [row] = await db.update(shiftLogs).set(input.updates).where(eq(shiftLogs.id, input.id)).returning();
        return row ? JSON.stringify({ success: true, shiftLog: row }) : JSON.stringify({ error: "Not found" });
      }
      case "delete_shift_log": {
        await db.delete(shiftLogs).where(eq(shiftLogs.id, input.id));
        return JSON.stringify({ success: true, deleted: input.id });
      }
      case "create_daily_schedule": {
        const [row] = await db.insert(dailyScheduler).values({ date: input.date, timeBlock: input.timeBlock || "", machineArea: input.machineArea || "", scheduledWork: input.scheduledWork, priority: input.priority || "Normal", productionImpact: input.productionImpact || "No", preWorkMessage: `Planned: ${input.machineArea || "TBD"}`, completionMessage: `Complete: ${input.machineArea || "TBD"}`, status: input.status || "Planned" }).returning();
        return JSON.stringify({ success: true, entry: row });
      }
      case "update_daily_schedule": {
        const [row] = await db.update(dailyScheduler).set(input.updates).where(eq(dailyScheduler.id, input.id)).returning();
        return row ? JSON.stringify({ success: true, entry: row }) : JSON.stringify({ error: "Not found" });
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
        const [row] = await db.insert(maintenanceUpdates).values({ woId: input.woId, technician: input.technician || "Admin AI", status: input.status || "Complete", workPerformed: input.workPerformed || "", partsUsed: input.partsUsed || "", downtimeMinutes: input.downtimeMinutes || 0, safetyConcern: input.safetyConcern || "No", followUpRequired: input.followUpRequired || "No", nextDueDate: input.nextDueDate || null }).returning();
        if (input.status) {
          const woUpdates: any = { status: input.status, updatedAt: new Date() };
          if (/complete|done/i.test(input.status)) woUpdates.completedDate = new Date().toISOString().slice(0, 10);
          await db.update(workOrders).set(woUpdates).where(eq(workOrders.woId, input.woId));
        }
        return JSON.stringify({ success: true, update: row });
      }
      case "get_messages": {
        let query = db.select().from(messages).orderBy(desc(messages.createdAt)).$dynamic();
        if (input.email && input.folder === "sent") query = query.where(eq(messages.fromEmail, input.email));
        else if (input.email) query = query.where(eq(messages.toEmail, input.email));
        const rows = await query;
        return JSON.stringify({ count: rows.length, messages: rows.slice(0, 50) });
      }
      case "delete_message": {
        await db.delete(messages).where(eq(messages.id, input.id));
        return JSON.stringify({ success: true, deleted: input.id });
      }
      case "broadcast_message": {
        const allUsers = await db.select({ email: appUsers.email, role: appUsers.role }).from(appUsers);
        const targets = input.targetRole === "all" ? allUsers : allUsers.filter(u => u.role === input.targetRole);
        let sent = 0;
        for (const user of targets) {
          await db.insert(messages).values({ fromEmail: ADMIN_EMAIL, fromName: "Admin AI", toEmail: user.email, subject: input.subject, body: input.body, messageType: "broadcast" });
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
        const totalDowntime = allUpdates.reduce((s, u) => s + (u.downtimeMinutes || 0), 0);
        return JSON.stringify({
          overview: { totalWorkOrders: allWo.length, openWorkOrders: openWo.length, criticalOpen: criticalWo.length, completionRate: Math.round((allWo.length - openWo.length) / Math.max(allWo.length, 1) * 100) + "%", totalMachines: allMach.length, machinesDown: downMach.length, totalPmEntries: allPm.length, overduePm: overduePm.length, openEscalations: openEsc.length, totalUsers: allUsers.length, usersByRole: { admin: allUsers.filter(u => u.role === "admin").length, management: allUsers.filter(u => u.role === "management").length, employee: allUsers.filter(u => u.role === "employee").length }, unreadNotifications: allNotifs.length, unreadMessages: allMsgs.length, totalDowntimeMinutes: totalDowntime },
          alerts: [...criticalWo.map(w => `Critical WO open: ${w.woId} - ${w.machineArea}`), ...overduePm.map(p => `PM overdue: ${p.machine} - ${p.pmTask}`), ...openEsc.map(e => `Escalation open: ${e.woId} - ${e.reason}`), ...downMach.map(m => `Machine down: ${m.manufacturer} ${m.model}`)],
        });
      }
      case "search_all": {
        const q = input.query;
        const results: any = {};
        const woRows = await db.select().from(workOrders).where(or(ilike(workOrders.woId, `%${q}%`), ilike(workOrders.machineArea, `%${q}%`), ilike(workOrders.taskScope, `%${q}%`), ilike(workOrders.category, `%${q}%`), ilike(workOrders.employeeName, `%${q}%`)));
        if (woRows.length) results.workOrders = { count: woRows.length, items: woRows.slice(0, 10) };
        const machRows = await db.select().from(machines).where(or(ilike(machines.manufacturer, `%${q}%`), ilike(machines.model, `%${q}%`), ilike(machines.machineType, `%${q}%`)));
        if (machRows.length) results.machines = { count: machRows.length, items: machRows.slice(0, 10) };
        const pmRows = await db.select().from(pmSchedule).where(or(ilike(pmSchedule.machine, `%${q}%`), ilike(pmSchedule.pmTask, `%${q}%`)));
        if (pmRows.length) results.pmSchedule = { count: pmRows.length, items: pmRows.slice(0, 10) };
        const userRows = await db.select({ id: appUsers.id, email: appUsers.email, displayName: appUsers.displayName, role: appUsers.role }).from(appUsers).where(or(ilike(appUsers.email, `%${q}%`), ilike(appUsers.displayName, `%${q}%`)));
        if (userRows.length) results.users = { count: userRows.length, items: userRows };
        const totalResults = Object.values(results).reduce((sum: number, r: any) => sum + r.count, 0);
        return JSON.stringify({ totalResults, results });
      }
      case "get_overdue_items": {
        const today = new Date().toISOString().slice(0, 10);
        const overdueWo = await db.select().from(workOrders).where(and(sql`${workOrders.dueDate} IS NOT NULL AND ${workOrders.dueDate} < ${today}`, sql`${workOrders.status} NOT IN ('Complete', 'Done', 'Closed')`));
        const overduePm = (await db.select().from(pmSchedule)).filter(p => p.nextDue && p.nextDue < today && p.status !== "Complete");
        const overdueEsc = (await db.select().from(escalations)).filter(e => e.status === "Open" && e.dueDate && e.dueDate < today);
        return JSON.stringify({ overdueWorkOrders: { count: overdueWo.length, items: overdueWo.slice(0, 20) }, overduePM: { count: overduePm.length, items: overduePm.slice(0, 20) }, overdueEscalations: { count: overdueEsc.length, items: overdueEsc.slice(0, 20) } });
      }
      case "bulk_update": {
        let updated = 0;
        for (const id of input.ids) {
          if (input.resource === "work-orders") await db.update(workOrders).set({ ...input.updates, updatedAt: new Date() }).where(eq(workOrders.woId, id));
          else if (input.resource === "machines") await db.update(machines).set(input.updates).where(eq(machines.id, parseInt(id)));
          else if (input.resource === "pm-schedule") await db.update(pmSchedule).set(input.updates).where(eq(pmSchedule.id, parseInt(id)));
          else if (input.resource === "daily-scheduler") await db.update(dailyScheduler).set(input.updates).where(eq(dailyScheduler.id, parseInt(id)));
          else if (input.resource === "escalations") await db.update(escalations).set(input.updates).where(eq(escalations.id, parseInt(id)));
          else if (input.resource === "notifications") await db.update(notifications).set(input.updates).where(eq(notifications.id, parseInt(id)));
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
        return JSON.stringify({ period: `Last ${hours} hours`, newWorkOrders: { count: recentWo.length, items: recentWo.slice(0, 15) }, contentChanges: { count: recentVersions.length, items: recentVersions.slice(0, 15) }, newEscalations: { count: recentEsc.length, items: recentEsc.slice(0, 15) } });
      }
      case "run_analytics": {
        const allWo = await db.select().from(workOrders);
        const allUpdates = await db.select().from(maintenanceUpdates);
        const allEsc = await db.select().from(escalations);
        const allPm = await db.select().from(pmSchedule);
        const allMach = await db.select().from(machines);
        switch (input.type) {
          case "completion_trends": {
            const completed = allWo.filter(w => /complete|done|closed/i.test(w.status || ""));
            const byMonth: Record<string, { total: number; completed: number }> = {};
            for (const w of allWo) { const month = (w.date || "unknown").slice(0, 7); if (!byMonth[month]) byMonth[month] = { total: 0, completed: 0 }; byMonth[month].total++; if (/complete|done|closed/i.test(w.status || "")) byMonth[month].completed++; }
            return JSON.stringify({ overall: { total: allWo.length, completed: completed.length, rate: Math.round(completed.length / Math.max(allWo.length, 1) * 100) + "%" }, byMonth });
          }
          case "downtime_analysis": {
            const totalMinutes = allUpdates.reduce((s, u) => s + (u.downtimeMinutes || 0), 0);
            const byWo: Record<string, number> = {};
            for (const u of allUpdates) byWo[u.woId] = (byWo[u.woId] || 0) + (u.downtimeMinutes || 0);
            return JSON.stringify({ totalDowntimeMinutes: totalMinutes, topDowntime: Object.entries(byWo).sort((a, b) => b[1] - a[1]).slice(0, 10) });
          }
          case "priority_distribution": {
            const byPriority: Record<string, number> = {};
            allWo.forEach(w => { byPriority[w.priority || "Normal"] = (byPriority[w.priority || "Normal"] || 0) + 1; });
            return JSON.stringify({ total: allWo.length, byPriority });
          }
          case "escalation_performance": {
            const resolved = allEsc.filter(e => e.status === "Resolved");
            return JSON.stringify({ total: allEsc.length, open: allEsc.filter(e => e.status === "Open").length, acknowledged: allEsc.filter(e => e.status === "Acknowledged").length, resolved: resolved.length });
          }
          case "employee_workload": {
            const byEmployee: Record<string, number> = {};
            allWo.forEach(w => { byEmployee[w.employeeName || "Unassigned"] = (byEmployee[w.employeeName || "Unassigned"] || 0) + 1; });
            return JSON.stringify({ byEmployee });
          }
          case "machine_status": {
            const byStatus: Record<string, number> = {};
            allMach.forEach(m => { byStatus[m.status || "Unknown"] = (byStatus[m.status || "Unknown"] || 0) + 1; });
            return JSON.stringify({ total: allMach.length, byStatus });
          }
          case "pm_compliance": {
            const today = new Date().toISOString().slice(0, 10);
            const current = allPm.filter(p => p.status === "Current").length;
            const overdue = allPm.filter(p => p.nextDue && p.nextDue < today && p.status !== "Complete").length;
            const complete = allPm.filter(p => p.status === "Complete").length;
            return JSON.stringify({ total: allPm.length, current, overdue, complete, complianceRate: Math.round((allPm.length - overdue) / Math.max(allPm.length, 1) * 100) + "%" });
          }
          default: return JSON.stringify({ error: "Unknown analytics type" });
        }
      }
      case "create_user": {
        const pwH = await hashPw(input.password);
        const [row] = await db.insert(appUsers).values({ email: input.email.toLowerCase(), displayName: input.displayName, passwordHash: pwH, role: input.role || "employee", firstLoginDone: false }).returning();
        return JSON.stringify({ success: true, user: { email: row.email, displayName: row.displayName, role: row.role } });
      }
      case "get_database_schema": {
        const result = await pool.query(`SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`);
        const tables: Record<string, any[]> = {};
        for (const row of result.rows) {
          if (!tables[row.table_name]) tables[row.table_name] = [];
          tables[row.table_name].push({ column: row.column_name, type: row.data_type, nullable: row.is_nullable, default: row.column_default });
        }
        return JSON.stringify({ tables });
      }
      case "execute_read_query": {
        const q = (input.query || "").trim();
        if (!/^SELECT/i.test(q)) return JSON.stringify({ error: "Only SELECT queries allowed" });
        const result = await pool.query(q);
        return JSON.stringify({ rowCount: result.rowCount, rows: result.rows.slice(0, 100) });
      }
      case "export_all_data": {
        const tableNames = input.tables?.length ? input.tables : ["work_orders", "pm_schedule", "machines", "daily_scheduler", "maintenance_updates", "notifications", "escalations", "app_users", "messages", "shift_logs", "site_content", "content_versions"];
        const data: Record<string, any> = {};
        const tableMap: Record<string, any> = { work_orders: workOrders, pm_schedule: pmSchedule, machines, daily_scheduler: dailyScheduler, maintenance_updates: maintenanceUpdates, notifications, escalations, app_users: appUsers, messages, shift_logs: shiftLogs, site_content: siteContent, content_versions: contentVersions };
        for (const t of tableNames) {
          if (tableMap[t]) data[t] = await db.select().from(tableMap[t]);
        }
        return JSON.stringify({ exportedAt: new Date().toISOString(), tables: data });
      }
      case "get_system_diagnostics": {
        const result = await pool.query(`SELECT relname AS table_name, n_live_tup AS row_count FROM pg_stat_user_tables ORDER BY relname`);
        return JSON.stringify({ tables: result.rows, timestamp: new Date().toISOString() });
      }
      default:
        return JSON.stringify({ error: `Unknown tool: ${name}` });
    }
  } catch (e: any) {
    return JSON.stringify({ error: e.message });
  }
}
