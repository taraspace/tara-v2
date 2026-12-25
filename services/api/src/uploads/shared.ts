import { sql } from "drizzle-orm";
import { z } from "zod";

import type { Db } from "../db/index.ts";

/**
 * Whether someone else's chat picture was sent to the shared Fellow of a team `me` is in now. The core owns those tables
 * and says who opens a chat (`core.opens_chat`); this only reads. A picture from any other chat is nobody else's.
 */
export async function sentToMyTeam(db: Db, me: string, key: string): Promise<boolean> {
  const sender = /^chat\/([^/]+)\//.exec(key)?.[1];
  if (!z.uuid().safeParse(sender).success) return false;
  // postgres.js answers with the rows, PGlite with `{ rows }`.
  const found = (await db.execute(sql`
    SELECT 1 FROM core.team_member mine
    JOIN core.chat c ON c.account_id = mine.team_id AND c.member_id IS NULL AND c.kind IN ('fellow', 'fellow_task') AND c.archived_at IS NULL
    JOIN core.turn t ON t.chat_id = c.id AND t.account_id = ${sender}::uuid
    JOIN core.message m ON m.turn_id = t.id AND m.body->'tara_attachments' @> to_jsonb(${key}::text)
    WHERE mine.account_id = ${me}::uuid AND mine.removed_at IS NULL AND core.opens_chat(c.account_id, c.member_id, ${me}::uuid)
    LIMIT 1`)) as unknown as unknown[] | { rows: unknown[] };
  return (Array.isArray(found) ? found : found.rows).length > 0;
}
