import { supabase } from "@/lib/supabaseClient";
import { logAuditEvent } from "@/hooks/useAuditLog";
import { sortRolesByPriority, type AppRole } from "@/lib/roles";

export interface RoleHistoryRow { user_id: string; role: AppRole; is_active: boolean; created_at: string }
export interface RolelessUser {
  user_id: string; full_name: string; email: string; roles: AppRole[];
  previousRoles: AppRole[]; created_at: string; last_seen_at: string | null;
}

/** Only previously authorized accounts; never include never-authorized profiles. */
export function getPreviouslyAuthorizedUsers(
  rows: readonly RoleHistoryRow[],
  profiles: readonly { user_id: string; full_name: string; email: string | null; last_seen_at: string | null }[],
): RolelessUser[] {
  const activeIds = new Set(rows.filter((r) => r.is_active).map((r) => r.user_id));
  const history = new Map<string, RoleHistoryRow[]>();
  for (const row of rows) {
    if (activeIds.has(row.user_id)) continue;
    history.set(row.user_id, [...(history.get(row.user_id) ?? []), row]);
  }
  return profiles.filter((p) => history.has(p.user_id)).map((p) => {
    const former = history.get(p.user_id) ?? [];
    return {
      user_id: p.user_id, full_name: p.full_name, email: p.email ?? "-", roles: [],
      previousRoles: sortRolesByPriority([...new Set(former.map((r) => r.role))]),
      created_at: former.map((r) => r.created_at).sort()[0] ?? "",
      last_seen_at: p.last_seen_at,
    };
  });
}

/** Caller remains admin-only via existing route and RLS; preserves row identity. */
export async function grantUserRole(userId: string, role: AppRole): Promise<void> {
  const { data: existing, error: readError } = await supabase.from("user_roles")
    .select("id, is_active").eq("user_id", userId).eq("role", role).maybeSingle();
  let error = readError;
  if (!error) {
    const result = existing
      ? await supabase.from("user_roles").update({ is_active: true }).eq("id", existing.id)
      : await supabase.from("user_roles").insert({ user_id: userId, role, is_active: true });
    error = result.error;
  }
  await logAuditEvent({ action: "ROLE_GRANT", resourcePath: `/admin/users/${userId}`, success: !error,
    details: JSON.stringify({ target_user_id: userId, role, reactivated: !!existing && !existing.is_active, error: error?.message }) });
  if (error) throw error;
}
