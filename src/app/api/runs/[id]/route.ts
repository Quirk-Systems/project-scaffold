import { NextResponse } from "next/server";
import { z } from "zod";
import { scoreRun } from "@/lib/quirk/experiments";
import { notFound, parseBody, serverError } from "@/lib/quirk/http";
import { runOutcomeEnum } from "@/lib/db/schema";
import { requireUser } from "@/lib/quirk/require-user";

export const dynamic = "force-dynamic";

const scoreSchema = z.object({
  outcome: z.enum(runOutcomeEnum.enumValues).optional(),
  score: z.number().optional(),
  notes: z.string().optional(),
});

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await requireUser("update runs");
  if (!user.ok) return user.response;

  const { id } = await params;
  const parsed = await parseBody(request, scoreSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const run = await scoreRun(id, parsed.data);
    if (!run) return notFound("Run not found");
    return NextResponse.json({ run });
  } catch (e) {
    return serverError(e);
  }
}
