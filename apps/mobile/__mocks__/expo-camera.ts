// Jest uses this for every test, because the real package needs an iPhone. It's the
// made-up camera in test-support/camera.ts, whose permission starts as never asked.
import { expoCamera } from "../test-support/camera";

module.exports = expoCamera;
