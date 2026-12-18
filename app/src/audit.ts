// Writing to the audit trail. Call record() in the same transaction as the
// change it describes, so the change and its record land together or not at all.
import type pg from "pg";
import type { Viewer } from "./auth/policy.ts";

type Db = pg.Pool | pg.PoolClient;

export interface AuditEvent {
  action: string;
  summary: string;
  brandId?: string | null;
  details?: Record<string, unknown>;
}

export type Actor = { userId: string | null; label: string };

/** Someone signed in on the screens. */
export const personActor = (v: Viewer): Actor => ({ userId: v.userId, label: v.name ? `${v.name} (${v.email})` : v.email });

/** One of us on the command line. --by names who, when the command takes it. */
export const commandLineActor = (by?: string | null): Actor => ({ userId: null, label: by?.trim() ? `${by.trim()}, command line` : "command line" });

/** A supplier answering through their spec link. */
export const supplierActor = (name: string, email: string, supplier: string): Actor => ({ userId: null, label: `${name} (${email}) at ${supplier}, by spec link` });

export const systemActor: Actor = { userId: null, label: "the app" };

export async function record(db: Db, actor: Actor, e: AuditEvent): Promise<void> {
  await db.query(
    "insert into audit_events (actor_user_id, actor, brand_id, action, summary, details) values ($1, $2, $3, $4, $5, $6)",
    [actor.userId, actor.label, e.brandId ?? null, e.action, e.summary, JSON.stringify(e.details ?? {})],
  );
}
