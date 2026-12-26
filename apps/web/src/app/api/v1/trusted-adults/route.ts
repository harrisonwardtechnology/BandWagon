import { report } from "@/lib/api-v1/handler";
import { badInput } from "@/lib/api-v1/policy";
import { createAccountLimit } from "@/lib/api-v1/rate-limit";
import { INVITE_LIMIT_WORDS, isInviteLimit, phoneInviteOnWebsite, rideNotFound } from "@/lib/api-v1/ride-errors";
import { rideRoute, type Repeat } from "@/lib/api-v1/ride-route";
import { trustedAdultInviteRequest } from "@/lib/api-v1/schemas";
import { trustedAdults } from "@/lib/api-v1/trusted-adults";
import { TooManyRequestsError } from "@/lib/auth-policy";
import { getDb } from "@/lib/db";
import { createDelegateInvitation } from "@/lib/household-delegates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const INVITES_PER_HOUR = 10;
const HOUR = 60 * 60;
/** Lets everyone through while Redis is down. The library counts invitations in the database too. */
const takeInviteToken = createAccountLimit();

export const GET = rideRoute({ auth: "session", organization: true }, ({ identity }) => trustedAdults(identity!));

/** Whether this person is a guardian of every one of these children, and each is in the community. */
async function areTheirChildren(personId: string, organizationId: string, childIds: string[]) {
  const result = await getDb()!.query(
    `select distinct gr.minor_person_id from guardian_relationships gr join memberships m on m.person_id=gr.minor_person_id and m.organization_id=$2 and m.status='active'
      where gr.guardian_person_id=$1 and gr.minor_person_id=any($3::uuid[])`,
    [personId, organizationId, childIds],
  );
  return result.rows.length === childIds.length;
}

/** Whether the email went out, and which invitation was made, are only known when it's sent, so they're kept. */
const invitedAgain: Repeat = {
  again: async ({ identity }, { emailSent, invitationId = null }) => ({ ...(await trustedAdults(identity!)), emailSent, invitationId }),
};

/** Invites a trusted adult by email, as the website does. The invitation's link holds a token, so it isn't sent: only whether an email went out. */
export const POST = rideRoute({ auth: "session", organization: true, repeat: invitedAgain }, async ({ request, identity, organizationId, body }, wrote) => {
  if ((body as { contactType?: unknown } | null)?.contactType === "phone") throw phoneInviteOnWebsite();
  const input = trustedAdultInviteRequest.safeParse(body);
  if (!input.success) throw badInput();
  const { allowed, retryAfterSeconds } = await takeInviteToken(`trusted-adult-invite:${identity!.userAccountId}`, INVITES_PER_HOUR, HOUR, (error) => report(error, request));
  if (!allowed) throw new TooManyRequestsError(INVITE_LIMIT_WORDS, retryAfterSeconds);

  // The library compares IDs as text.
  const childIds = [...new Set((input.data.childIds ?? []).map((id) => id.toLowerCase()))];
  if (!(await areTheirChildren(identity!.personId, organizationId!, childIds))) throw rideNotFound();

  try {
    const { emailSent, invitation } = await createDelegateInvitation(identity!, { ...input.data, childIds });
    const made = { emailSent, invitationId: invitation.id as string };
    await wrote(made);
    return { ...(await trustedAdults(identity!)), ...made };
  } catch (error) {
    // It counts the last hour and day, and doesn't say when either ends.
    if (isInviteLimit(error)) throw new TooManyRequestsError(INVITE_LIMIT_WORDS, HOUR);
    throw error;
  }
});
