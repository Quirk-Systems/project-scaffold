import { NextResponse } from "next/server";
import { requireUser } from "@/lib/quirk/require-user";
import { claimOffer, getOffer } from "@/lib/quirk/offers";
import { notFound, serverError } from "@/lib/quirk/http";

export const dynamic = "force-dynamic";

// The one-of-one moment: a single conditional UPDATE decides who obtains it.
// Losing the race is a 409, not an error — someone else simply got there.
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const user = await requireUser("claim an offer");
  if (!user.ok) return user.response;

  try {
    const existing = await getOffer(id);
    if (!existing) return notFound("Offer not found");

    const claimed = await claimOffer({
      offerId: id,
      userId: user.userId,
    });
    if (!claimed) {
      // Idempotent for the owner: a retry after a lost response, or a second
      // tab of the user who already holds it, gets their offer back.
      const current = await getOffer(id);
      if (current?.status === "claimed" && current.claimedBy === user.userId) {
        return NextResponse.json({ offer: current });
      }
      return NextResponse.json(
        { error: "Already claimed — this one is gone" },
        { status: 409 },
      );
    }
    return NextResponse.json({ offer: claimed });
  } catch (e) {
    return serverError(e);
  }
}
