import { NativeTabs } from "expo-router/native-tabs";

import { t } from "../../strings";

// The iPhone's own tab bar. It follows light and dark by itself.
const TABS = [
  { name: "home", label: "tabHome", icon: "house", selected: "house.fill" },
  { name: "rides", label: "tabRides", icon: "car", selected: "car.fill" },
  { name: "pass", label: "tabPass", icon: "ticket", selected: "ticket.fill" },
  { name: "alerts", label: "tabAlerts", icon: "bell", selected: "bell.fill" },
  { name: "account", label: "tabAccount", icon: "person.crop.circle", selected: "person.crop.circle.fill" },
] as const;

export default function AppLayout() {
  return (
    <NativeTabs>
      {TABS.map(({ name, label, icon, selected }) => (
        <NativeTabs.Trigger key={name} name={name} accessibilityLabel={t(label)}>
          <NativeTabs.Trigger.Icon sf={{ default: icon, selected }} />
          <NativeTabs.Trigger.Label>{t(label)}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      ))}
    </NativeTabs>
  );
}
