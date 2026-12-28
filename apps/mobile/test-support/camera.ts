// A made-up iPhone camera: iOS's camera permission and codes held in front of it. Typed
// from the real package, so it can't drift from it. __mocks__/expo-camera.ts puts it in
// every test. A test about the camera adds: beforeEach(() => camera.reset());
import type * as Camera from "expo-camera";
import { createElement, useEffect } from "react";
import { View } from "react-native";

type Permission = "granted" | "denied" | "undetermined";
type Props = Camera.CameraViewProps;

const start = {
  permission: "undetermined" as Permission,
  /** What the person taps when iOS asks. */
  answer: "granted" as Permission,
};

/** The props of each camera that's on, as last drawn. */
const on = new Set<{ props: Props }>();

export const camera = {
  ...start,
  reset() {
    Object.assign(camera, start);
    Object.values(permissions).forEach((one) => one.mockClear());
  },
  /** How many cameras are on. */
  running: () => on.size,
  /** What the one that's on was told. */
  props: () => [...on][0]?.props,
  /** Holds a code in front of the camera, which reads it once each time this is called. */
  read(data: string) {
    on.forEach(({ props }) => props.onBarcodeScanned?.({ type: "qr", data, cornerPoints: [], bounds: { origin: { x: 0, y: 0 }, size: { width: 0, height: 0 } } }));
  },
  /** iOS stops the camera. */
  fail: () => on.forEach(({ props }) => props.onMountError?.({ message: "Camera session was reset" })),
};

const permission = () =>
  ({
    status: camera.permission,
    granted: camera.permission === "granted",
    canAskAgain: camera.permission === "undetermined",
    expires: "never",
  }) as Awaited<ReturnType<typeof Camera.Camera.getCameraPermissionsAsync>>;

function CameraView(props: Props) {
  // Like iOS, opening the camera before the person has said yes would ask them.
  if (camera.permission !== "granted") throw new Error("The camera was opened without permission");
  useEffect(() => {
    const one = { props };
    on.add(one);
    return () => void on.delete(one);
  }, [props]);
  return createElement(View, { testID: "camera", style: props.style, accessible: props.accessible, accessibilityLabel: props.accessibilityLabel });
}

/** The library's own two, reached only through its Camera object. */
export const permissions = {
  getCameraPermissionsAsync: jest.fn(async () => permission()),
  requestCameraPermissionsAsync: jest.fn(async () => {
    // iOS only asks once. After that it gives the same answer without asking.
    if (camera.permission === "undetermined") camera.permission = camera.answer;
    return permission();
  }),
} satisfies Partial<typeof Camera.Camera>;

export const expoCamera = { CameraView, Camera: permissions };
