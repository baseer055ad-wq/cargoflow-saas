import "server-only";

import { createAdminClient } from "./supabase/admin";

export async function logAudit(input: {
  actorId: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  details?: Record<string, unknown>;
}): Promise<void> {
  try {
    const admin = createAdminClient();
    await admin.from("audit_logs").insert({
      actor_id: input.actorId,
      action: input.action,
      entity_type: input.entityType || null,
      entity_id: input.entityId || null,
      details: input.details || {},
    });
  } catch (error) {
    console.error("Audit log failed", error);
  }
}
