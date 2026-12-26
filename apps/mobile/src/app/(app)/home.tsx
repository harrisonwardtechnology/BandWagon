import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { CommunitySwitcher } from "../../components/CommunitySwitcher";
import { StateMessage, StateScreen } from "../../components/StateScreen";
import { Busy, useColors } from "../../components/ui";
import { eventDay, rideTime, useDashboard } from "../../home/dashboard";
import { useSession } from "../../session/SessionProvider";
import { t } from "../../strings";
import { communityColors } from "../../theme";

const DATE = { weekday: "short", month: "short", day: "numeric" } as const;
/** In the phone's own language and time zone. */
const dateAndTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { ...DATE, hour: "numeric", minute: "2-digit" });

/** A heading and its lines. The empty lines are left out. */
function Card({ title, lines }: { title: string; lines: (string | null)[] }) {
  const colors = useColors();
  return (
    <View style={[styles.card, { backgroundColor: colors.field }]}>
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.title }]}>
        {title}
      </Text>
      {lines.map((line, index) =>
        line ? (
          <Text key={index} style={[styles.line, { color: colors.body }]}>
            {line}
          </Text>
        ) : null,
      )}
    </View>
  );
}

export default function Home() {
  const colors = useColors();
  const { communities, communityId } = useSession();
  const community = communities.find((one) => one.id === communityId);
  const { answer, refreshing, refresh, retry } = useDashboard(communityId);

  if (!community) return <StateScreen kind="empty" />;

  const header = communityColors(community.branding);
  const { nextEvent, nextRide, openRequests } = answer?.summary ?? {};

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      {/* The header scrolls too, so a long name can't crowd out the screen at large text sizes. */}
      <ScrollView
        testID="home-scroll"
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.title} />}
      >
        <View testID="community-header" style={[styles.header, { backgroundColor: header.background }]}>
          {communities.length > 1 ? (
            <CommunitySwitcher color={header.text} />
          ) : (
            <Text accessibilityRole="header" style={[styles.name, { color: header.text }]}>
              {community.displayName}
            </Text>
          )}
        </View>
        {!answer ? <Busy busy /> : null}
        {answer?.problem ? <StateMessage kind={answer.problem} onRetry={retry} /> : null}
        {answer?.summary ? (
          <>
            <Card
              title={t("nextEvent")}
              lines={
                nextEvent
                  ? [
                      nextEvent.title,
                      nextEvent.all_day
                        ? eventDay(nextEvent.starts_at!).toLocaleDateString(undefined, DATE)
                        : dateAndTime(nextEvent.starts_at!),
                      nextEvent.location_name,
                    ]
                  : [t("noEvents")]
              }
            />
            <Card
              title={t("nextRide")}
              lines={
                nextRide
                  ? [
                      nextRide.event_title ?? t("rideWithoutEvent"),
                      dateAndTime(rideTime(nextRide)!),
                      t("rideDriver").replace("{name}", () => nextRide.driver_name),
                    ]
                  : [t("noRides")]
              }
            />
            <Card
              title={t("requestsTitle")}
              lines={[
                openRequests
                  ? t(openRequests === 1 ? "oneRequest" : "manyRequests").replace("{count}", String(openRequests))
                  : t("noRequests"),
              ]}
            />
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { flexGrow: 1, padding: 16, gap: 16 },
  header: { borderRadius: 12, paddingHorizontal: 16, paddingVertical: 8, minHeight: 60, justifyContent: "center" },
  name: { fontSize: 22, fontWeight: "700" },
  card: { borderRadius: 12, padding: 16, gap: 4 },
  heading: { fontSize: 20, fontWeight: "700" },
  line: { fontSize: 17 },
});
