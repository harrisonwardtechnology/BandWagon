// Which fields of the website's trusted adults screen reach a phone. Every field is
// picked by name and nothing is spread. Pure functions only. Keep imports relative
// so tests can load this file.
import type { z } from "zod";
import { DELEGATE_SCOPES, type DelegateScope, type DelegateScopes } from "../household-delegate-policy.ts";
import type { trustedAdultsResponse } from "./schemas.ts";

export type TrustedAdults = z.infer<typeof trustedAdultsResponse>;

type Row = Record<string, any>;
/** The parts of getHouseholdDelegates' answer that are read. */
export type HouseholdRows = Record<"children" | "delegates" | "invitations", Row[]>;

const SCOPE_FIELDS: Record<DelegateScope, keyof DelegateScopes> = {
  request_rides: "requestRides",
  approve_rides: "approveRides",
  view_ride_details: "viewRideDetails",
  receive_notifications: "receiveNotifications",
};
const mayDo = (scopes: DelegateScopes) => DELEGATE_SCOPES.filter((scope) => scopes[SCOPE_FIELDS[scope]]);

const moment = (value: Date | string) => new Date(value).toISOString();
const momentOrNull = (value: Date | string | null) => (value === null ? null : moment(value));

/** `household` is null for someone who doesn't manage one. `families` come from getDelegateOverview. */
export function mapTrustedAdults(household: HouseholdRows | null, families: Row[]): TrustedAdults {
  const children = household?.children ?? [];
  return {
    canManage: household !== null,
    trustedAdults: (household?.delegates ?? []).filter((row) => row.status !== "revoked").map((row) => ({
      id: row.id,
      name: row.name,
      relationshipLabel: row.relationshipLabel,
      status: row.state,
      mayDo: mayDo(row.scopes),
      allChildren: row.childScope === "all",
      childNames: children.filter((child) => row.childScope === "all" || row.childIds.includes(child.id)).map((child) => child.name),
      endsAt: momentOrNull(row.endsAt),
    })),
    invitations: (household?.invitations ?? []).filter((row) => row.state === "active").map((row) => ({
      id: row.id,
      contactHint: row.contactHint,
      relationshipLabel: row.relationshipLabel,
      sentAt: moment(row.createdAt),
      expiresAt: moment(row.expiresAt),
    })),
    familiesHelped: families.map((row) => ({
      id: row.delegateId,
      householdName: row.householdName,
      status: row.state,
      mayDo: mayDo(row.scopes),
      endsAt: momentOrNull(row.endsAt),
    })),
  };
}
