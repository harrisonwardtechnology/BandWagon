// The ride screen's own guards. In the app the store empties on a lock and on a
// change of community, which also takes an address off the screen. Here the store
// never empties, so only the screen itself can.
import { act, fireEvent, render, screen } from "@testing-library/react-native";

import Ride from "../src/app/(app)/rides/ride/[id]";
import { overview, ride } from "../test-support/rides";

const mockOverview = overview({ rides: [ride("Away Game", null, "confirmed", { id: "r1", pickupLocationId: "l1" })] });
let mockSession = { status: "signedIn", communityId: "north" };
const mockReaders = new Set<() => void>();
jest.mock("../src/rides/store", () => ({
  useRides: () => ({ overview: mockOverview, state: "ready", refresh: async () => {} }),
}));
jest.mock("../src/session/SessionProvider", () => {
  const { useSyncExternalStore } = jest.requireActual("react");
  const subscribe = (reader: () => void) => {
    mockReaders.add(reader);
    return () => mockReaders.delete(reader);
  };
  return { useSession: () => useSyncExternalStore(subscribe, () => mockSession) };
});
jest.mock("../src/rides/api", () => ({
  viewLocation: async () => ({ location: { label: null, address: "1 Test Way" } }),
}));
jest.mock("expo-router", () => ({
  router: {},
  useFocusEffect: () => {},
  useLocalSearchParams: () => ({ id: "r1" }),
  useNavigation: () => ({ isFocused: () => true }),
  useSegments: () => [],
}));

const become = (next: Partial<typeof mockSession>) =>
  act(async () => {
    mockSession = { ...mockSession, ...next };
    mockReaders.forEach((reader) => reader());
  });
const address = () => screen.queryByText("1 Test Way");

beforeEach(async () => {
  mockSession = { status: "signedIn", communityId: "north" };
  await render(<Ride />);
  await fireEvent.press(screen.getByRole("button", { name: "Show Pickup Address" }));
  expect(address()).toBeTruthy();
});

test("a lock takes the whole ride off the screen, and the address is gone after it", async () => {
  await become({ status: "locked" });
  expect(screen.queryByText("Away Game")).toBeNull();
  expect(address()).toBeNull();
  await become({ status: "signedIn" });
  expect(screen.getByText("Away Game")).toBeTruthy();
  expect(address()).toBeNull();
});

test("another community starts the ride afresh, with no address", async () => {
  await become({ communityId: "south" });
  expect(screen.getByText("Away Game")).toBeTruthy();
  expect(address()).toBeNull();
});
