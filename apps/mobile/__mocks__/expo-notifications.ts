// Jest uses this for every test, because the real package needs an iPhone. It's the
// made-up phone in test-support/notifications.ts, whose alert permission starts as never
// asked, so a test that isn't about alerts sends nothing about them until sign-out.
import { notifications } from "../test-support/notifications";

module.exports = notifications;
