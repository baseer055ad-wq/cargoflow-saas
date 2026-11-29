import type { Metadata } from "next";

import { DashboardShell } from "@/components/DashboardShell";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import type { AuditLog, Profile } from "@/lib/types";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Audit log" };
export const dynamic = "force-dynamic";

export default async function AdminAuditPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const params = await searchParams;
  const page = Math.max(1, Number(params.page || 1) || 1);
  const pageSize = 50;
  const { profile } = await requireAdmin();
  const admin = createAdminClient();

  const { data, count } = await admin
    .from("audit_logs")
    .select("*", { count: "exact" })
    .order("created_at", { ascending: false })
    .range((page - 1) * pageSize, page * pageSize - 1);

  const logs = (data || []) as AuditLog[];
  const actorIds = [...new Set(logs.map((log) => log.actor_id).filter(Boolean))] as string[];
  const { data: actors } = actorIds.length
    ? await admin.from("profiles").select("id, email, full_name").in("id", actorIds)
    : { data: [] as Array<Pick<Profile, "id" | "email" | "full_name">> };
  const actorMap = new Map((actors || []).map((actor) => [actor.id, actor]));

  const total = count || 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <DashboardShell profile={profile} title="Audit log" subtitle="Security-relevant actions across the platform">
      <div className="dash-card">
        <div className="dash-card-head">
          <div>
            <h2>Recent activity</h2>
            <p>{total} recorded events</p>
          </div>
        </div>

        {logs.length === 0 ? (
          <div className="empty-state">No audit events yet.</div>
        ) : (
          <div className="table-wrap">
            <table className="dash-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Entity</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => {
                  const actor = log.actor_id ? actorMap.get(log.actor_id) : null;
                  return (
                    <tr key={log.id}>
                      <td>{formatDate(log.created_at, true)}</td>
                      <td>
                        <b>{actor?.full_name || actor?.email || "System"}</b>
                        <small>{actor?.email || log.actor_id || "—"}</small>
                      </td>
                      <td>
                        <code style={{ fontSize: 10 }}>{log.action}</code>
                      </td>
                      <td>
                        {log.entity_type || "—"}
                        <small>{log.entity_id || ""}</small>
                      </td>
                      <td>
                        <code style={{ fontSize: 9.5, wordBreak: "break-word" }}>{JSON.stringify(log.details)}</code>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {pages > 1 ? (
          <div className="form-actions">
            {page > 1 ? (
              <a className="btn btn-secondary btn-sm" href={`/admin/audit?page=${page - 1}`}>
                ← Previous
              </a>
            ) : null}
            <span className="badge draft">
              Page {page} of {pages}
            </span>
            {page < pages ? (
              <a className="btn btn-secondary btn-sm" href={`/admin/audit?page=${page + 1}`}>
                Next →
              </a>
            ) : null}
          </div>
        ) : null}
      </div>
    </DashboardShell>
  );
}
