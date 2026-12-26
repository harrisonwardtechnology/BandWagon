// Asking first, before something that can't be taken back in the app.
import { Alert } from "react-native";

import { sessionPass } from "../../session/store";
import { t, type StringKey } from "../../strings";

export function confirmFirst(
  title: StringKey,
  keep: StringKey,
  label: StringKey,
  send: () => void,
  /** `name` goes where the title says {name}. `message` says what follows. */
  { name = "", message }: { name?: string; message?: StringKey } = {},
) {
  // An alert stays up through a lock, and then its button must do nothing.
  const stillOpen = sessionPass();
  Alert.alert(
    t(title).replace("{name}", () => name),
    message && t(message),
    [
      { text: t(keep), style: "cancel" },
      {
        text: t(label),
        style: "destructive",
        onPress: () => {
          if (stillOpen()) send();
        },
      },
    ],
  );
}
