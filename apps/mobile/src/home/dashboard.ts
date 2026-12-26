// What Home shows, and how it is fetched. It lives in memory only.
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import { ApiError } from "../api/problem";
import type { Dashboard, DashboardResponse } from "../api/types";
import { useSession } from "../session/SessionProvider";
import { authedRequest } from "../session/store";

type Event = Dashboard["events"][number];
type Ride = Dashboard["rides"][number];

const DAY = 24 * 60 * 60 * 1000;
// The statuses the website counts as "Active Ride Requests" on its product home,
// apps/web/src/app/app/page.tsx. Keep the two the same.
const STILL_OPEN: Dashboard["requests"][number]["status"][] = ["open", "pending_approval", "matched"];
const UNDER_WAY: Ride["status"][] = ["driver_en_route", "arrived", "picked_up"];

export const rideTime = (ride: Ride) => ride.scheduled_pickup_at ?? ride.event_starts_at;

/**
 * The calendar day of an all-day event, at midnight on this phone. Calendars store
 * it as midnight UTC, which in America would otherwise read as the day before.
 */
export function eventDay(startsAt: string): Date {
  const at = new Date(startsAt);
  return at.getUTCHours() === 0 && at.getUTCMinutes() === 0
    ? new Date(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate())
    : new Date(at.getFullYear(), at.getMonth(), at.getDate());
}

/** The next event, the next ride and how many of the family's requests are still open. */
export function summarize({ events, rides, requests }: Dashboard, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const upcoming = (event: Event) =>
    event.starts_at !== null &&
    (event.all_day ? eventDay(event.starts_at) >= today : new Date(event.starts_at) >= now);
  const nextEvent =
    events.filter(upcoming).sort((a, b) => Date.parse(a.starts_at!) - Date.parse(b.starts_at!))[0] ?? null;

  // A ride under way comes first. A day-old one was never marked finished.
  const rank = (ride: Ride) => (UNDER_WAY.includes(ride.status) ? 0 : 1);
  const nextRide =
    rides
      .filter((ride) => {
        const time = rideTime(ride);
        if (!time) return false;
        const at = Date.parse(time);
        if (UNDER_WAY.includes(ride.status)) return at >= now.getTime() - DAY;
        return ride.status === "confirmed" && at >= now.getTime();
      })
      .sort((a, b) => rank(a) - rank(b) || Date.parse(rideTime(a)!) - Date.parse(rideTime(b)!))[0] ?? null;

  const openRequests = requests.filter((request) => STILL_OPEN.includes(request.status)).length;
  return { nextEvent, nextRide, openRequests };
}

type Answer = { communityId: string } & (
  | { summary: ReturnType<typeof summarize>; problem?: undefined }
  | { summary?: undefined; problem: "offline" | "unavailable" }
);

/** Goes up each time the app comes back from the background. */
function useReturns(): number {
  const [returns, setReturns] = useState(0);
  useEffect(() => {
    let away = false;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") away = true;
      if (state !== "active" || !away) return;
      away = false;
      setReturns((count) => count + 1);
    });
    return () => subscription.remove();
  }, []);
  return returns;
}

/** The dashboard for one community. An answer for any other community is never returned. */
export function useDashboard(communityId: string | null) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // Goes up with each request, so only the newest one's answer is kept.
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    if (!communityId) return;
    let next: Answer;
    try {
      const { dashboard } = await authedRequest<DashboardResponse>("/api/v1/dashboard", {
        organizationId: communityId,
      });
      next = { communityId, summary: summarize(dashboard as Dashboard) };
    } catch (error) {
      const offline = error instanceof ApiError && error.problem.code === "offline";
      next = { communityId, problem: offline ? "offline" : "unavailable" };
    }
    if (mine !== latest.current) return;
    setAnswer(next);
    setRefreshing(false);
  }, [communityId]);

  useEffect(() => {
    setRefreshing(false);
    void load();
  }, [load]);

  // Asked again once for each return. One that ends at the lock waits for the unlock.
  const { status } = useSession();
  const returns = useReturns();
  const answered = useRef(0);
  useEffect(() => {
    if (status !== "signedIn" || returns === answered.current) return;
    answered.current = returns;
    void load();
  }, [status, returns, load]);

  const refresh = () => {
    setRefreshing(true);
    void load();
  };
  /** Back to loading, then ask again. */
  const retry = () => {
    setAnswer(null);
    void load();
  };

  return { answer: answer?.communityId === communityId ? answer : null, refreshing, refresh, retry };
}
