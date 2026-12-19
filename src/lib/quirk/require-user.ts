import { NextResponse } from "next/server";

import { auth } from "@/lib/auth";
import { logger } from "@/lib/logger";

export type RequireUserResult =
  { ok: true; userId: string } | { ok: false; response: NextResponse };

/**
 * Gate a mutation on a signed-in user. Fails closed both ways: no session is
 * a 401, and so is a session lookup that throws (a provider or configuration
 * failure), which would otherwise surface as a bare 500 from Next. Checks
 * `session.user.id`, never the truthiness of the session wrapper: Auth.js has
 * shipped an advisory where a misconfiguration populated that wrapper.
 */
export async function requireUser(action: string): Promise<RequireUserResult> {
  let userId: string | undefined;
  try {
    userId = (await auth())?.user?.id ?? undefined;
  } catch (error) {
    logger.error({ err: error }, "session lookup failed; refusing mutation");
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Could not verify your session. Sign in again." },
        { status: 401 },
      ),
    };
  }
  if (!userId) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: `Sign in to ${action}` },
        { status: 401 },
      ),
    };
  }
  return { ok: true, userId };
}
