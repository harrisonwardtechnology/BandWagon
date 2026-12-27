// The switches the website's Notifications page has, for the community on screen. Each
// shows what the server said, and a tap sends only that one.
import type { AlertSettingsBody, AlertSettingsResponse } from "../../api/types";
import { t, type StringKey } from "../../strings";
import { SwitchRow } from "../SwitchRow";

type Name = keyof AlertSettingsResponse["settings"];

const SWITCHES: [Name, StringKey][] = [
  ["push", "switchPush"],
  ["email", "switchEmail"],
  ["text", "switchText"],
  ["textCriticalOnly", "switchTextCriticalOnly"],
  ["reminderPush", "switchReminderPush"],
  ["reminderEmail", "switchReminderEmail"],
  ["reminderText", "switchReminderText"],
];

type Props = {
  settings: AlertSettingsResponse["settings"];
  disabled: boolean;
  onChange: (change: AlertSettingsBody) => void;
};

export function AlertSwitches({ settings, disabled, onChange }: Props) {
  return (
    <>
      {SWITCHES.map(([name, label]) => (
        <SwitchRow
          key={name}
          label={t(label)}
          on={settings[name]}
          disabled={disabled}
          onPress={() => onChange({ [name]: !settings[name] })}
        />
      ))}
    </>
  );
}
