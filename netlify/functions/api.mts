import type { Config, Context } from "@netlify/functions";
import { db } from "../../db/index.js";
import {
  workOrders, pmSchedule, machines, dailyScheduler, maintenanceUpdates,
  notifications, escalations, appUsers, messages, shiftLogs, siteContent,
  contentVersions, aiCredits, creditLedger, uploadedWorkbooks,
} from "../../db/schema.js";
import { eq, desc, and, or, like, sql, asc, ilike } from "drizzle-orm";
import { AGENT_PERMISSION_POLICY } from "../../shared/agent-permissions.mjs";

const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Content-Type": "application/json" } });

const err = (msg: string, status = 400) => json({ error: msg }, status);

const ADMIN_EMAIL = "jay.graceffo@icloud.com";
const ADMIN_PASSWORD_HASH = "93a087b909ce181eca4c78a4b25f7e0afc342cc13f087e749a8731a78525e3de";

// Permanent credit floor — the reported balance can never fall below this.
// Mirrors CREDIT_FLOOR in ai-chat.mts so every surface shows the same guarantee.
const CREDIT_FLOOR = 100;

async function hashPw(pw: string): Promise<string> {
  const data = new TextEncoder().encode(pw);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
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

function cleanCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function firstText(row: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = cleanCell(row[key]);
    if (value) return value;
  }
  const normalized = new Map(Object.entries(row).map(([key, value]) => [
    key.toLowerCase().replace(/[^a-z0-9]/g, ""),
    cleanCell(value),
  ]));
  for (const key of keys) {
    const value = normalized.get(key.toLowerCase().replace(/[^a-z0-9]/g, ""));
    if (value) return value;
  }
  return "";
}

function hasUsefulCells(row: Record<string, unknown>): boolean {
  return Object.values(row || {}).some((value) => cleanCell(value) !== "");
}

export default async (req: Request, context: Context) => {
  const url = new URL(req.url);
  const segments = url.pathname
    .replace(/^\/\.netlify\/functions\/api\/?/, "")
    .replace(/^\/api\/?/, "")
    .split("/")
    .filter(Boolean);
  const resource = segments[0];
  const id = segments[1];
  const method = req.method;

  try {
    // ──── AUTH ────
    if (resource === "auth") {
      if (id === "login" && method === "POST") {
        const body = await req.json();
        const email = (body.email || "").toLowerCase().trim();
        const password = body.password || "";
        const pin = body.pin || "";

        if (!email) return err("Email is required");

        const [user] = await db.select().from(appUsers).where(eq(appUsers.email, email));

        if (!user) return err("Invalid credentials", 401);

        if (pin && user.usePin && user.pinHash) {
          const pinH = await hashPw(pin);
          if (pinH !== user.pinHash) return err("Invalid PIN", 401);
        } else {
          const pwH = await hashPw(password);
          if (pwH !== user.passwordHash) return err("Invalid credentials", 401);
        }

        return json({
          email: user.email,
          displayName: user.displayName,
          role: user.role,
          firstLoginDone: user.firstLoginDone,
          usePin: user.usePin,
          selectedMachine: user.selectedMachine,
        });
      }

      if (id === "register" && method === "POST") {
        const body = await req.json();
        const email = (body.email || "").toLowerCase().trim();
        const password = body.password || "";
        const displayName = body.displayName || email.split("@")[0];
        const role = email === ADMIN_EMAIL ? "admin" : (body.role || "employee");

        if (!email || !password) return err("Email and password required");

        const existing = await db.select().from(appUsers).where(eq(appUsers.email, email));
        if (existing.length) return err("User already exists");

        const pwH = await hashPw(password);
        const [user] = await db.insert(appUsers).values({
          email,
          displayName,
          passwordHash: pwH,
          role,
          firstLoginDone: false,
        }).returning();

        return json({ email: user.email, displayName: user.displayName, role: user.role }, 201);
      }

      if (id === "setup-pin" && method === "POST") {
        const body = await req.json();
        const email = (body.email || "").toLowerCase().trim();
        const pin = body.pin || "";
        if (!email || !pin || pin.length !== 4) return err("Valid 4-digit PIN required");

        const pinH = await hashPw(pin);
        const [user] = await db.update(appUsers).set({
          pinHash: pinH, usePin: true, firstLoginDone: true, updatedAt: new Date(),
        }).where(eq(appUsers.email, email)).returning();

        return user ? json({ success: true }) : err("User not found", 404);
      }

      if (id === "change-password" && method === "POST") {
        const body = await req.json();
        const email = (body.email || "").toLowerCase().trim();
        const newPassword = body.newPassword || "";
        if (!email || !newPassword) return err("Email and new password required");

        const pwH = await hashPw(newPassword);
        const [user] = await db.update(appUsers).set({
          passwordHash: pwH, firstLoginDone: true, updatedAt: new Date(),
        }).where(eq(appUsers.email, email)).returning();

        return user ? json({ success: true }) : err("User not found", 404);
      }

      if (id === "complete-first-login" && method === "POST") {
        const body = await req.json();
        const email = (body.email || "").toLowerCase().trim();
        const [user] = await db.update(appUsers).set({
          firstLoginDone: true, updatedAt: new Date(),
        }).where(eq(appUsers.email, email)).returning();
        return user ? json({ success: true }) : err("User not found", 404);
      }

      if (id === "select-machine" && method === "POST") {
        const body = await req.json();
        const email = (body.email || "").toLowerCase().trim();
        const [user] = await db.update(appUsers).set({
          selectedMachine: body.machine, updatedAt: new Date(),
        }).where(eq(appUsers.email, email)).returning();
        return user ? json({ success: true }) : err("User not found", 404);
      }

      if (id === "seed-admin" && method === "POST") {
        const [existing] = await db.select().from(appUsers).where(eq(appUsers.email, ADMIN_EMAIL));
        if (existing) {
          await db.update(appUsers).set({
            displayName: "Jay Graceffo",
            passwordHash: ADMIN_PASSWORD_HASH,
            role: "admin",
            firstLoginDone: true,
            updatedAt: new Date(),
          }).where(eq(appUsers.email, ADMIN_EMAIL));
          return json({ exists: true, repaired: true });
        }
        await db.insert(appUsers).values({
          email: ADMIN_EMAIL,
          displayName: "Jay Graceffo",
          passwordHash: ADMIN_PASSWORD_HASH,
          role: "admin",
          firstLoginDone: true,
        });
        return json({ created: true }, 201);
      }

      if (id === "users" && method === "GET") {
        const rows = await db.select({
          id: appUsers.id, email: appUsers.email, displayName: appUsers.displayName,
          role: appUsers.role, selectedMachine: appUsers.selectedMachine,
          firstLoginDone: appUsers.firstLoginDone, usePin: appUsers.usePin,
        }).from(appUsers).orderBy(asc(appUsers.displayName));
        return json(rows);
      }
    }

    // ──── MESSAGES / INBOX ────
    if (resource === "messages") {
      if (id === "unread-count" && method === "GET") {
        const email = url.searchParams.get("email") || "";
        if (!email) return json({ count: 0 });
        const rows = await db.select().from(messages).where(
          and(eq(messages.toEmail, email), eq(messages.isRead, false))
        );
        return json({ count: rows.length });
      }

      if (id === "mark-all-read" && method === "POST") {
        const body = await req.json();
        const email = body.email || "";
        if (email) {
          await db.update(messages).set({ isRead: true }).where(
            and(eq(messages.toEmail, email), eq(messages.isRead, false))
          );
        }
        return json({ success: true });
      }

      if (method === "GET" && !id) {
        const userEmail = url.searchParams.get("email") || "";
        const folder = url.searchParams.get("folder") || "inbox";
        const msgType = url.searchParams.get("type") || "";

        let query = db.select().from(messages).orderBy(desc(messages.createdAt)).$dynamic();
        const conditions: any[] = [];

        if (folder === "inbox" && userEmail) {
          conditions.push(eq(messages.toEmail, userEmail));
        } else if (folder === "sent" && userEmail) {
          conditions.push(eq(messages.fromEmail, userEmail));
        }
        if (msgType) conditions.push(eq(messages.messageType, msgType));
        if (conditions.length) query = query.where(and(...conditions));

        return json(await query);
      }

      if (method === "GET" && id) {
        const [row] = await db.select().from(messages).where(eq(messages.id, parseInt(id)));
        return row ? json(row) : err("Not found", 404);
      }

      if (method === "POST" && !id) {
        const body = await req.json();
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
          "notification",
          body.relatedWoId
        );

        return json(msg, 201);
      }

      if (method === "PUT" && id) {
        const body = await req.json();
        const updates: any = {};
        if (body.isRead !== undefined) updates.isRead = body.isRead;
        if (body.replied !== undefined) updates.replied = body.replied;
        const [row] = await db.update(messages).set(updates).where(eq(messages.id, parseInt(id))).returning();
        return row ? json(row) : err("Not found", 404);
      }
    }

    // ──── SHIFT LOGS ────
    if (resource === "shift-logs") {
      if (method === "GET") {
        const dateFilter = url.searchParams.get("date") || "";
        let query = db.select().from(shiftLogs).orderBy(desc(shiftLogs.createdAt)).$dynamic();
        if (dateFilter) query = query.where(eq(shiftLogs.logDate, dateFilter));
        return json(await query);
      }
      if (method === "POST") {
        const body = await req.json();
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

        return json(row, 201);
      }
      if (method === "PUT" && id) {
        const body = await req.json();
        const [row] = await db.update(shiftLogs).set(body).where(eq(shiftLogs.id, parseInt(id))).returning();
        return row ? json(row) : err("Not found", 404);
      }
    }

    // ──── WORK ORDERS ────
    if (resource === "work-orders") {
      if (method === "GET" && !id) {
        const search = url.searchParams.get("search") || "";
        const status_filter = url.searchParams.get("status") || "";
        const priority_filter = url.searchParams.get("priority") || "";
        let query = db.select().from(workOrders).orderBy(asc(workOrders.woId)).$dynamic();
        const conditions: any[] = [];
        if (search) {
          conditions.push(or(
            ilike(workOrders.woId, `%${search}%`),
            ilike(workOrders.machineArea, `%${search}%`),
            ilike(workOrders.taskScope, `%${search}%`),
            ilike(workOrders.category, `%${search}%`)
          ));
        }
        if (status_filter) conditions.push(eq(workOrders.status, status_filter));
        if (priority_filter) conditions.push(eq(workOrders.priority, priority_filter));
        if (conditions.length) query = query.where(and(...conditions));
        return json(await query);
      }
      if (method === "GET" && id) {
        const [row] = await db.select().from(workOrders).where(eq(workOrders.woId, id));
        return row ? json(row) : err("Not found", 404);
      }
      if (method === "POST") {
        const body = await req.json();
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
          relatedWoId: woId,
          targetRole: "all",
        });

        await sendAdminInbox(
          `Work Order Created: ${woId}`,
          `Category: ${row.category}\nMachine: ${row.machineArea}\nTask: ${row.taskScope}\nPriority: ${row.priority}\nSubmitted by: ${row.employeeName}`,
          "work_order",
          woId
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
            type: "critical",
            relatedWoId: woId,
            targetRole: "management",
          });
        }

        return json(row, 201);
      }
      if (method === "PUT" && id) {
        const body = await req.json();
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
        const [row] = await db.update(workOrders).set(updates).where(eq(workOrders.woId, id)).returning();

        if (row) {
          await sendAdminInbox(
            `Work Order Updated: ${id}`,
            `Status: ${row.status}\nMachine: ${row.machineArea}\nTask: ${row.taskScope}`,
            "work_order_update",
            id
          );
        }

        return row ? json(row) : err("Not found", 404);
      }
      if (method === "DELETE" && id) {
        await db.delete(workOrders).where(eq(workOrders.woId, id));
        return json({ deleted: true });
      }
    }

    // ──── MAINTENANCE UPDATES ────
    if (resource === "maintenance-updates") {
      if (method === "GET") {
        const woFilter = url.searchParams.get("woId");
        let query = db.select().from(maintenanceUpdates).orderBy(desc(maintenanceUpdates.createdAt)).$dynamic();
        if (woFilter) query = query.where(eq(maintenanceUpdates.woId, woFilter));
        return json(await query);
      }
      if (method === "POST") {
        const body = await req.json();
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
          relatedWoId: body.woId,
          targetRole: "all",
        });

        await sendAdminInbox(
          `Maintenance Update: ${body.woId}`,
          `Tech: ${body.technician}\nStatus: ${body.status}\nWork: ${body.workPerformed}\nDowntime: ${body.downtimeMinutes} min`,
          "maintenance_update",
          body.woId
        );

        return json(update, 201);
      }
    }

    // ──── PM SCHEDULE ────
    if (resource === "pm-schedule") {
      if (method === "GET") {
        const machineFilter = url.searchParams.get("machine") || "";
        let query = db.select().from(pmSchedule).orderBy(asc(pmSchedule.nextDue)).$dynamic();
        if (machineFilter) query = query.where(ilike(pmSchedule.machine, `%${machineFilter}%`));
        return json(await query);
      }
      if (method === "POST") {
        const body = await req.json();
        const [row] = await db.insert(pmSchedule).values({
          machine: body.machine,
          frequency: body.frequency,
          scheduledWeek: body.scheduledWeek || "",
          pmTask: body.pmTask,
          status: body.status || "Current",
          nextDue: body.nextDue || "",
          requiresDowntime: body.requiresDowntime || "No",
          notes: body.notes || null,
        }).returning();
        return json(row, 201);
      }
      if (method === "PUT" && id) {
        const body = await req.json();
        const [row] = await db.update(pmSchedule).set(body).where(eq(pmSchedule.id, parseInt(id))).returning();
        return row ? json(row) : err("Not found", 404);
      }
      if (method === "DELETE" && id) {
        await db.delete(pmSchedule).where(eq(pmSchedule.id, parseInt(id)));
        return json({ deleted: true });
      }
    }

    // ──── MACHINES ────
    if (resource === "machines") {
      if (method === "GET") {
        const search = url.searchParams.get("search") || "";
        let query = db.select().from(machines).orderBy(asc(machines.manufacturer)).$dynamic();
        if (search) {
          query = query.where(or(
            ilike(machines.manufacturer, `%${search}%`),
            ilike(machines.model, `%${search}%`),
            ilike(machines.machineType, `%${search}%`)
          ));
        }
        return json(await query);
      }
      if (method === "POST") {
        const body = await req.json();
        const [row] = await db.insert(machines).values(body).returning();
        return json(row, 201);
      }
      if (method === "PUT" && id) {
        const body = await req.json();
        const [row] = await db.update(machines).set(body).where(eq(machines.id, parseInt(id))).returning();
        return row ? json(row) : err("Not found", 404);
      }
    }

    // ──── DAILY SCHEDULER ────
    if (resource === "daily-scheduler") {
      if (method === "GET") {
        const dateFilter = url.searchParams.get("date") || "";
        let query = db.select().from(dailyScheduler).orderBy(asc(dailyScheduler.date)).$dynamic();
        if (dateFilter) query = query.where(eq(dailyScheduler.date, dateFilter));
        return json(await query);
      }
      if (method === "POST") {
        const body = await req.json();
        const [row] = await db.insert(dailyScheduler).values({
          date: body.date,
          timeBlock: body.timeBlock || "",
          machineArea: body.machineArea || "",
          scheduledWork: body.scheduledWork || "",
          priority: body.priority || "Normal",
          productionImpact: body.productionImpact || "No",
          preWorkMessage: body.preWorkMessage || `Planned maintenance update: ${body.machineArea}. Work planned for ${body.date}. Expected impact: ${body.productionImpact || "No"}.`,
          completionMessage: body.completionMessage || `Maintenance complete: ${body.machineArea}. Status: returned to service/waiting.`,
          status: body.status || "Planned",
        }).returning();
        return json(row, 201);
      }
      if (method === "PUT" && id) {
        const body = await req.json();
        const [row] = await db.update(dailyScheduler).set(body).where(eq(dailyScheduler.id, parseInt(id))).returning();
        return row ? json(row) : err("Not found", 404);
      }
    }

    // ──── NOTIFICATIONS ────
    if (resource === "notifications") {
      if (method === "GET") {
        const unreadOnly = url.searchParams.get("unread") === "true";
        const role = url.searchParams.get("role") || "all";
        let query = db.select().from(notifications).orderBy(desc(notifications.createdAt)).$dynamic();
        const conditions: any[] = [];
        if (unreadOnly) conditions.push(eq(notifications.read, false));
        if (role !== "all") conditions.push(or(eq(notifications.targetRole, role), eq(notifications.targetRole, "all")));
        if (conditions.length) query = query.where(and(...conditions));
        return json(await query);
      }
      if (method === "PUT" && id) {
        const body = await req.json();
        const [row] = await db.update(notifications).set(body).where(eq(notifications.id, parseInt(id))).returning();
        return row ? json(row) : err("Not found", 404);
      }
      if (method === "POST" && id === "mark-all-read") {
        await db.update(notifications).set({ read: true }).where(eq(notifications.read, false));
        return json({ success: true });
      }
    }

    // ──── ESCALATIONS ────
    if (resource === "escalations") {
      if (method === "GET") {
        const statusFilter = url.searchParams.get("status") || "";
        let query = db.select().from(escalations).orderBy(desc(escalations.createdAt)).$dynamic();
        if (statusFilter) query = query.where(eq(escalations.status, statusFilter));
        return json(await query);
      }
      if (method === "POST") {
        const body = await req.json();
        const dueDate = new Date();
        dueDate.setDate(dueDate.getDate() + (body.priority === "Critical" ? 1 : 3));
        const [row] = await db.insert(escalations).values({
          woId: body.woId,
          reason: body.reason,
          priority: body.priority || "High",
          status: "Open",
          dueDate: body.dueDate || dueDate.toISOString().slice(0, 10),
        }).returning();
        await db.update(workOrders).set({ escalated: true }).where(eq(workOrders.woId, body.woId));
        await db.insert(notifications).values({
          title: `Escalation: ${body.woId}`,
          message: body.reason,
          type: "critical",
          relatedWoId: body.woId,
          targetRole: "management",
        });
        await sendAdminInbox(
          `Escalation Created: ${body.woId}`,
          `Reason: ${body.reason}\nPriority: ${body.priority}\nDue: ${row.dueDate}`,
          "escalation",
          body.woId
        );
        return json(row, 201);
      }
      if (method === "PUT" && id) {
        const body = await req.json();
        const updates: any = {};
        if (body.status) updates.status = body.status;
        if (body.respondedBy) updates.respondedBy = body.respondedBy;
        if (body.responseNote) updates.responseNote = body.responseNote;
        if (body.dueDate) updates.dueDate = body.dueDate;
        if (body.status === "Resolved" || body.status === "Acknowledged") {
          updates.respondedAt = new Date();
        }
        const [row] = await db.update(escalations).set(updates).where(eq(escalations.id, parseInt(id))).returning();
        if (row) {
          await db.insert(notifications).values({
            title: `Escalation ${body.status}: ${row.woId}`,
            message: `${body.respondedBy || "Management"}: ${body.responseNote || "Reviewed"}`,
            type: "success",
            relatedWoId: row.woId,
            targetRole: "all",
          });
          await sendAdminInbox(
            `Escalation ${body.status}: ${row.woId}`,
            `By: ${body.respondedBy}\nNote: ${body.responseNote}`,
            "escalation_response",
            row.woId
          );
        }
        return row ? json(row) : err("Not found", 404);
      }
    }

    // ──── KPI / METRICS ────
    if (resource === "metrics") {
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

      return json({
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
    }

    // ──── SITE CONTENT (Inline Edits) ────
    if (resource === "site-content") {
      if (method === "GET") {
        const rows = await db.select().from(siteContent).orderBy(asc(siteContent.contentKey));
        return json(rows);
      }
      if (method === "PUT" && id) {
        const body = await req.json();
        const key = decodeURIComponent(id);
        const existing = await db.select().from(siteContent).where(eq(siteContent.contentKey, key));
        if (existing.length) {
          await db.insert(contentVersions).values({
            contentKey: key,
            contentValue: existing[0].contentValue,
            changedBy: existing[0].updatedBy || null,
            changeSource: body.changeSource || "manual",
          });
          const [row] = await db.update(siteContent).set({
            contentValue: body.contentValue,
            updatedBy: body.updatedBy || null,
            updatedAt: new Date(),
          }).where(eq(siteContent.contentKey, key)).returning();
          return json(row);
        } else {
          const [row] = await db.insert(siteContent).values({
            contentKey: key,
            contentValue: body.contentValue,
            updatedBy: body.updatedBy || null,
          }).returning();
          return json(row, 201);
        }
      }
      if (method === "DELETE" && id) {
        const key = decodeURIComponent(id);
        await db.delete(siteContent).where(eq(siteContent.contentKey, key));
        return json({ deleted: true });
      }
    }

    // ──── CONTENT VERSIONS ────
    if (resource === "content-versions") {
      if (method === "GET" && !id) {
        const key = url.searchParams.get("key") || "";
        const since = url.searchParams.get("since") || "";
        let query = db.select().from(contentVersions).orderBy(desc(contentVersions.createdAt)).$dynamic();
        const conditions: any[] = [];
        if (key) conditions.push(eq(contentVersions.contentKey, key));
        if (since) conditions.push(sql`${contentVersions.createdAt} >= ${new Date(since)}`);
        if (conditions.length) query = query.where(and(...conditions));
        const rows = await query;
        return json(rows);
      }

      if (method === "POST" && id === "revert") {
        const body = await req.json();
        const versionId = body.versionId;
        if (!versionId) return err("versionId is required");
        const [version] = await db.select().from(contentVersions).where(eq(contentVersions.id, versionId));
        if (!version) return err("Version not found", 404);

        const existing = await db.select().from(siteContent).where(eq(siteContent.contentKey, version.contentKey));
        if (existing.length) {
          await db.insert(contentVersions).values({
            contentKey: version.contentKey,
            contentValue: existing[0].contentValue,
            changedBy: body.revertedBy || "admin",
            changeSource: "revert",
          });
          const [row] = await db.update(siteContent).set({
            contentValue: version.contentValue,
            updatedBy: body.revertedBy || "admin",
            updatedAt: new Date(),
          }).where(eq(siteContent.contentKey, version.contentKey)).returning();
          return json({ success: true, reverted: row, fromVersion: versionId });
        } else {
          const [row] = await db.insert(siteContent).values({
            contentKey: version.contentKey,
            contentValue: version.contentValue,
            updatedBy: body.revertedBy || "admin",
          }).returning();
          return json({ success: true, restored: row, fromVersion: versionId });
        }
      }

      if (method === "POST" && id === "revert-to-time") {
        const body = await req.json();
        const targetTime = body.targetTime;
        if (!targetTime) return err("targetTime is required (ISO string)");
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
              contentKey: current.contentKey,
              contentValue: current.contentValue,
              changedBy: body.revertedBy || "admin",
              changeSource: "time-revert",
            });
            await db.update(siteContent).set({
              contentValue: closest.contentValue,
              updatedBy: body.revertedBy || "admin",
              updatedAt: new Date(),
            }).where(eq(siteContent.contentKey, current.contentKey));
            reverted.push(current.contentKey);
          }
        }

        return json({ success: true, revertedKeys: reverted, targetTime });
      }
    }

    // ──── INLINE DATA EDIT (generic resource field update) ────
    if (resource === "inline-edit" && method === "PUT") {
      const body = await req.json();
      const target = body.resource;
      const recordId = body.recordId;
      const field = body.field;
      const value = body.value;

      if (!target || !recordId || !field) return err("resource, recordId, and field are required");

      const allowedFields: Record<string, string[]> = {
        "work-orders": ["date", "startTime", "endTime", "priority", "category", "machineArea", "taskScope", "status", "productionImpact", "followUp", "completedDate", "employeeName", "machineDown", "communication", "dueDate"],
        "machines": ["manufacturer", "model", "year", "machineType", "serialNumber", "tier", "status", "notes"],
        "pm-schedule": ["machine", "frequency", "scheduledWeek", "pmTask", "status", "nextDue", "requiresDowntime", "notes"],
        "daily-scheduler": ["date", "timeBlock", "machineArea", "scheduledWork", "priority", "productionImpact", "preWorkMessage", "completionMessage", "status"],
        "shift-logs": ["logDate", "shift", "employeeName", "machine", "notes", "startTime", "endTime", "status"],
        "escalations": ["reason", "priority", "status", "responseNote", "dueDate"],
        "notifications": ["title", "message", "type"],
      };

      if (!allowedFields[target]?.includes(field)) return err("Field not editable: " + field, 403);

      const updatePayload: any = {};
      updatePayload[field] = value;

      if (target === "work-orders") {
        updatePayload.updatedAt = new Date();
        const [row] = await db.update(workOrders).set(updatePayload).where(eq(workOrders.woId, recordId)).returning();
        return row ? json(row) : err("Not found", 404);
      }
      if (target === "machines") {
        const [row] = await db.update(machines).set(updatePayload).where(eq(machines.id, parseInt(recordId))).returning();
        return row ? json(row) : err("Not found", 404);
      }
      if (target === "pm-schedule") {
        const [row] = await db.update(pmSchedule).set(updatePayload).where(eq(pmSchedule.id, parseInt(recordId))).returning();
        return row ? json(row) : err("Not found", 404);
      }
      if (target === "daily-scheduler") {
        const [row] = await db.update(dailyScheduler).set(updatePayload).where(eq(dailyScheduler.id, parseInt(recordId))).returning();
        return row ? json(row) : err("Not found", 404);
      }
      if (target === "shift-logs") {
        const [row] = await db.update(shiftLogs).set(updatePayload).where(eq(shiftLogs.id, parseInt(recordId))).returning();
        return row ? json(row) : err("Not found", 404);
      }
      if (target === "escalations") {
        const [row] = await db.update(escalations).set(updatePayload).where(eq(escalations.id, parseInt(recordId))).returning();
        return row ? json(row) : err("Not found", 404);
      }
      if (target === "notifications") {
        const [row] = await db.update(notifications).set(updatePayload).where(eq(notifications.id, parseInt(recordId))).returning();
        return row ? json(row) : err("Not found", 404);
      }
      return err("Unknown resource: " + target, 400);
    }

    // ──── SEED DATA ────
    if (resource === "seed" && method === "POST") {
      const body = await req.json();
      let inserted = { workOrders: 0, pmSchedule: 0, machines: 0, dailyScheduler: 0 };

      if (body.replace === true) {
        await db.delete(dailyScheduler);
        await db.delete(pmSchedule);
        await db.delete(machines);
        await db.delete(workOrders);
      }

      if (body.workOrders?.length) {
        for (const wo of body.workOrders) {
          try {
            if (!hasUsefulCells(wo)) continue;
            const values = {
              woId: firstText(wo, ["WO ID", "woId", "Work Order", "Work Order ID"]),
              date: firstText(wo, ["Date", "date", "Submitted Date"]),
              startTime: firstText(wo, ["Start", "startTime", "Start Time"]),
              endTime: firstText(wo, ["End", "endTime", "End Time"]),
              priority: firstText(wo, ["Priority", "priority"]) || "Normal",
              category: firstText(wo, ["Category", "category"]),
              machineArea: firstText(wo, ["Machine / Area", "machineArea", "Machine", "Area", "Equipment"]),
              taskScope: firstText(wo, ["Task / Scope", "taskScope", "Task", "Scope", "Description", "Request"]),
              status: firstText(wo, ["Status", "status"]) || "Planned",
              productionImpact: firstText(wo, ["Production Impact", "productionImpact", "Impact"]) || "No",
              followUp: firstText(wo, ["Follow-Up", "followUp", "Follow Up"]) || null,
              completedDate: firstText(wo, ["Completed Date", "completedDate", "Closed Date"]) || null,
              communication: firstText(wo, ["Communication + Closeout", "communication", "Communication", "Closeout"]) || "Pre-work notice + completion notice required",
              escalated: false,
            };
            if (!values.machineArea && !values.taskScope) continue;
            if (!values.woId) values.woId = `WO-${String(inserted.workOrders + 1).padStart(3, "0")}`;
            const existing = await db.select().from(workOrders).where(eq(workOrders.woId, values.woId));
            if (existing.length) await db.update(workOrders).set({ ...values, updatedAt: new Date() }).where(eq(workOrders.woId, values.woId));
            else await db.insert(workOrders).values(values);
            inserted.workOrders++;
          } catch (e) { /* skip duplicates */ }
        }
      }

      if (body.pmSchedule?.length) {
        for (const pm of body.pmSchedule) {
          if (!hasUsefulCells(pm)) continue;
          const machine = firstText(pm, ["Machine", "machine", "Machine / Area", "Equipment"]);
          const pmTask = firstText(pm, ["PM Task", "pmTask", "Task", "Maintenance Task"]);
          if (!machine || !pmTask) continue;
          await db.insert(pmSchedule).values({
            machine,
            frequency: firstText(pm, ["Frequency", "frequency", "Interval"]) || "As needed",
            scheduledWeek: firstText(pm, ["Scheduled Week", "scheduledWeek", "Week"]),
            pmTask,
            status: firstText(pm, ["Status", "status"]) || "Current",
            nextDue: firstText(pm, ["Next Due", "nextDue", "Due Date"]),
            requiresDowntime: firstText(pm, ["Requires Downtime", "requiresDowntime", "Downtime"]) || "No",
            notes: firstText(pm, ["Notes", "notes"]) || null,
          });
          inserted.pmSchedule++;
        }
      }

      if (body.machines?.length) {
        for (const m of body.machines) {
          if (!hasUsefulCells(m)) continue;
          const manufacturer = firstText(m, ["Manufacturer", "manufacturer", "Make"]) || "Unknown";
          const model = firstText(m, ["Model", "model", "Machine", "Machine Name"]);
          if (!model) continue;
          await db.insert(machines).values({
            manufacturer,
            model,
            year: firstText(m, ["Year", "year"]),
            machineType: firstText(m, ["Machine Type", "machineType", "Type"]),
            serialNumber: firstText(m, ["Serial Number", "serialNumber", "Serial"]),
            tier: firstText(m, ["Tier", "tier"]),
            status: firstText(m, ["Status", "status"]) || "Running",
            notes: firstText(m, ["Notes", "notes"]) || null,
          });
          inserted.machines++;
        }
      }

      if (body.dailyScheduler?.length) {
        for (const ds of body.dailyScheduler) {
          if (!hasUsefulCells(ds)) continue;
          const date = firstText(ds, ["Date", "date"]);
          const scheduledWork = firstText(ds, ["Scheduled Work", "scheduledWork", "Work", "Task", "Machine Tasks", "Daily Start Up Tasks-All Machines", "Daily Start Up Tasks"]);
          if (!date || !scheduledWork) continue;
          await db.insert(dailyScheduler).values({
            date,
            timeBlock: firstText(ds, ["Time Block", "timeBlock", "Time"]),
            machineArea: firstText(ds, ["Machine / Area", "machineArea", "Machine", "Area", "Equipment"]),
            scheduledWork,
            priority: firstText(ds, ["Priority", "priority"]) || "Normal",
            productionImpact: firstText(ds, ["Production Impact", "productionImpact", "Impact"]) || "No",
            preWorkMessage: firstText(ds, ["Pre-Work Teams Message", "preWorkMessage", "Pre Work Teams Message", "Pre-Work Message"]),
            completionMessage: firstText(ds, ["Completion Message", "completionMessage", "Closeout Message"]),
            status: firstText(ds, ["Status", "status", "End of Day Status", "Machine Task Status", "Machine Task Status2"]) || "Planned",
          });
          inserted.dailyScheduler++;
        }
      }

      // Seed admin user
      const existingAdmin = await db.select().from(appUsers).where(eq(appUsers.email, ADMIN_EMAIL));
      if (!existingAdmin.length) {
        await db.insert(appUsers).values({
          email: ADMIN_EMAIL,
          displayName: "Jay Graceffo",
          passwordHash: ADMIN_PASSWORD_HASH,
          role: "admin",
          firstLoginDone: true,
        });
      } else {
        await db.update(appUsers).set({
          displayName: "Jay Graceffo",
          passwordHash: ADMIN_PASSWORD_HASH,
          role: "admin",
          firstLoginDone: true,
          updatedAt: new Date(),
        }).where(eq(appUsers.email, ADMIN_EMAIL));
      }

      return json({ success: true, inserted });
    }

    // ──── UPLOADED WORKBOOKS ────
    if (resource === "workbooks") {
      if (method === "GET") {
        const [latest] = await db.select().from(uploadedWorkbooks).orderBy(desc(uploadedWorkbooks.createdAt)).limit(1);
        return json(latest || null);
      }
      if (method === "POST") {
        const body = await req.json();
        if (!body.fileName || !body.workbookData || !Array.isArray(body.sheetNames)) {
          return err("Workbook fileName, sheetNames, and workbookData are required");
        }
        const [row] = await db.insert(uploadedWorkbooks).values({
          fileName: body.fileName,
          sheetNames: body.sheetNames,
          workbookData: body.workbookData,
          uploadedBy: body.uploadedBy || null,
        }).returning();
        return json(row, 201);
      }
    }

    // ──── DATA EXPORT ────
    if (resource === "export" && method === "GET") {
      const tables = (url.searchParams.get("tables") || "").split(",").filter(Boolean);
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
          case "app_users": {
            exportData.tables[table] = await db.select({
              id: appUsers.id, email: appUsers.email, displayName: appUsers.displayName,
              role: appUsers.role, firstLoginDone: appUsers.firstLoginDone,
              selectedMachine: appUsers.selectedMachine, createdAt: appUsers.createdAt,
            }).from(appUsers);
            break;
          }
          case "messages": exportData.tables[table] = await db.select().from(messages); break;
          case "shift_logs": exportData.tables[table] = await db.select().from(shiftLogs); break;
          case "site_content": exportData.tables[table] = await db.select().from(siteContent); break;
          case "content_versions": exportData.tables[table] = await db.select().from(contentVersions); break;
        }
      }

      return json(exportData);
    }

    // ──── DUPLICATE DETECTION ────
    if (resource === "duplicates" && method === "GET") {
      const target = url.searchParams.get("resource") || "";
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
        return json({ resource: target, count: dupes.length, duplicates: dupes });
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
        return json({ resource: target, count: dupes.length, duplicates: dupes });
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
        return json({ resource: target, count: dupes.length, duplicates: dupes });
      }
      return err("Specify resource: work-orders, machines, or pm-schedule");
    }

    // ──── BULK DELETE ────
    if (resource === "bulk-delete" && method === "POST") {
      const body = await req.json();
      const target = body.resource;
      const ids: string[] = body.ids || [];
      if (!target || !ids.length) return err("resource and ids required");
      let deleted = 0;
      for (const id of ids) {
        if (target === "work-orders") { await db.delete(workOrders).where(eq(workOrders.woId, id)); deleted++; }
        else if (target === "machines") { await db.delete(machines).where(eq(machines.id, parseInt(id))); deleted++; }
        else if (target === "pm-schedule") { await db.delete(pmSchedule).where(eq(pmSchedule.id, parseInt(id))); deleted++; }
        else if (target === "daily-scheduler") { await db.delete(dailyScheduler).where(eq(dailyScheduler.id, parseInt(id))); deleted++; }
        else if (target === "notifications") { await db.delete(notifications).where(eq(notifications.id, parseInt(id))); deleted++; }
      }
      return json({ success: true, deleted });
    }

    // ──── USER MANAGEMENT (admin only) ────
    if (resource === "auth" && id === "update-role" && method === "PUT") {
      const body = await req.json();
      const email = (body.email || "").toLowerCase().trim();
      if (email === ADMIN_EMAIL) return err("Cannot change the primary admin's role", 403);
      const [user] = await db.update(appUsers).set({
        role: body.role, updatedAt: new Date(),
      }).where(eq(appUsers.email, email)).returning();
      return user ? json({ email: user.email, role: user.role }) : err("User not found", 404);
    }

    if (resource === "auth" && id === "delete-user" && method === "DELETE") {
      const email = (url.searchParams.get("email") || "").toLowerCase().trim();
      if (email === ADMIN_EMAIL) return err("Cannot delete the primary admin account", 403);
      if (!email) return err("Email required");
      await db.delete(appUsers).where(eq(appUsers.email, email));
      return json({ deleted: true });
    }

    // ──── AGENT PERMISSIONS (read-only; permanent, non-revocable) ────
    if (resource === "agent") {
      if (id === "permissions" && method === "GET") {
        return json(AGENT_PERMISSION_POLICY);
      }
      // Any attempt to mutate permissions is permanently refused.
      if (id === "permissions" && method !== "GET") {
        return err("Admin AI Agent permissions are permanent and cannot be modified or revoked.", 403);
      }
    }

    // ──── CREDITS (accrual model — balance only ever goes up) ────
    if (resource === "credits") {
      const account = (url.searchParams.get("account") || ADMIN_EMAIL).toLowerCase().trim();

      if ((id === "balance" || !id) && method === "GET") {
        const [row] = await db.select().from(aiCredits).where(eq(aiCredits.accountEmail, account));
        return json({
          account,
          balance: Math.max(row?.balance ?? 0, CREDIT_FLOOR),
          totalAccrued: row?.totalAccrued ?? 0,
          floor: CREDIT_FLOOR,
          policy: "accrual",
        });
      }

      if (id === "ledger" && method === "GET") {
        const rows = await db
          .select()
          .from(creditLedger)
          .where(eq(creditLedger.accountEmail, account))
          .orderBy(desc(creditLedger.createdAt))
          .limit(100);
        return json(rows);
      }
    }

    return err("Not found", 404);
  } catch (error: any) {
    console.error("API Error:", error);
    return err(error.message || "Internal server error", 500);
  }
};

export const config: Config = {
  path: "/api/*",
};
