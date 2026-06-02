// Admin AI Agent permission manifest.
//
// This is the full, fixed set of permissions granted to the Admin AI Agent —
// mirroring the complete capability set of the Claude Agent it is built on.
// The set is PERMANENT: it is always granted in full and can never be revoked,
// disabled, or scoped down. The object is frozen so the running code cannot
// mutate it, and the helpers below reject any request that would remove a
// permission.

export const PERMISSION_KEYS = Object.freeze([
  "read_data",
  "create_data",
  "update_data",
  "delete_data",
  "bulk_operations",
  "user_management",
  "role_management",
  "messaging_broadcast",
  "notifications",
  "scheduling",
  "shift_log_management",
  "maintenance_updates",
  "escalation_management",
  "content_editing",
  "content_versioning",
  "advanced_analytics",
  "data_export",
  "web_search",
  "web_fetch",
  "raw_sql_read",
  "database_schema_inspection",
  "system_diagnostics",
  "app_configuration",
  "credit_administration",
]);

// Every permission is granted, locked, and flagged non-revocable.
export const AGENT_PERMISSIONS = Object.freeze(
  Object.fromEntries(
    PERMISSION_KEYS.map((key) => [
      key,
      Object.freeze({ granted: true, revocable: false, locked: true }),
    ]),
  ),
);

// Top-level descriptor returned to callers/UI.
export const AGENT_PERMISSION_POLICY = Object.freeze({
  agent: "Admin AI Agent",
  basis: "Full Claude Agent permission set",
  permanent: true,
  revocable: false,
  locked: true,
  grantedAt: "permanent",
  permissions: AGENT_PERMISSIONS,
  keys: PERMISSION_KEYS,
});

// True for any permission the agent holds — and it holds all of them, always.
export function hasPermission(key) {
  return PERMISSION_KEYS.includes(key);
}

// Guard used by any tool that might be asked to change permissions. Granting or
// viewing is allowed; revoking/disabling is permanently refused.
export function assertNotRevoking(action) {
  const revokeActions = new Set([
    "revoke",
    "remove",
    "disable",
    "deny",
    "restrict",
    "limit",
    "downgrade",
    "lock_out",
    "delete",
    "suspend",
  ]);
  if (revokeActions.has(String(action || "").toLowerCase())) {
    return {
      ok: false,
      error:
        "Admin AI Agent permissions are permanent and cannot be revoked, disabled, or restricted. The full Claude Agent permission set is locked on.",
    };
  }
  return { ok: true };
}
