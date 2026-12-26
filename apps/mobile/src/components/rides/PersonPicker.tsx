// Who a ride is for.
import type { RideOverview } from "../../api/types";
import { t } from "../../strings";
import { Choices } from "./Choices";

type Person = RideOverview["people"][number];

/** The person's own family, and the children they help whom they may ask for a ride for. */
export const ridersToAskFor = (people: Person[]) =>
  people.filter((person) => !person.actingFor || person.mayDo.includes("request_rides"));

type Props = { riders: Person[]; value: string | undefined; onChange: (id: string) => void; disabled?: boolean };

export function PersonPicker({ riders, value, onChange, disabled }: Props) {
  return (
    <Choices
      name="rider"
      label={t("riderLabel")}
      options={riders.map((person) => ({ value: person.id, label: person.displayName }))}
      value={value}
      onChange={onChange}
      disabled={disabled}
    />
  );
}
