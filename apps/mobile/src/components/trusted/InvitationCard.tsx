// An invitation nobody has accepted yet. It never says it was sent, because an
// email may have failed.
import type { TrustedAdultsResponse } from "../../api/types";
import { dateAndTime } from "../../rides/format";
import { t } from "../../strings";
import { Card } from "../rides/Card";
import { confirmFirst } from "../rides/confirm";
import { Button } from "../ui";

export type Invitation = TrustedAdultsResponse["invitations"][number];

type Props = {
  invitation: Invitation;
  /** Left out, the card has no Cancel Invitation. */
  onCancel?: () => void;
  busy?: boolean;
};

export function InvitationCard({ invitation, onCancel, busy = false }: Props) {
  const who = invitation.contactHint ?? t("hiddenAddress");
  return (
    <Card
      title={who}
      lines={[invitation.relationshipLabel, t("invitationEnds").replace("{when}", () => dateAndTime(invitation.expiresAt))]}
    >
      {onCancel ? (
        <Button
          label={t("cancelInvitation")}
          accessibilityLabel={t("cancelInvitationFor").replace("{name}", () => who)}
          onPress={() =>
            confirmFirst(
              // The question names the address, so it's clear which one is about to go.
              invitation.contactHint ? "cancelInvitationTitle" : "cancelHiddenInvitationTitle",
              "keepIt",
              "cancelInvitation",
              onCancel,
              { name: who },
            )
          }
          disabled={busy}
          plain
        />
      ) : null}
    </Card>
  );
}
