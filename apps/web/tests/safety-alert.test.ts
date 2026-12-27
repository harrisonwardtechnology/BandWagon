import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";

// The real safety alert, with the database and the router replaced.
type World = { route: (personId: string) => Promise<unknown>; failInsertFor: string | null; alerted: string[]; notified: unknown[]; audits: number };
const world = {} as World;
Object.assign(globalThis, { safetyWorld: world });
const STUBS: Record<string, string> = {
  "@/lib/db": `const w = globalThis.safetyWorld; export const getDb = () => ({ async query(sql, params) {
    if (/from rides r/.test(sql)) return { rowCount: 1, rows: [{ id: "ride", organization_id: "org", requester_person_id: "requester", driver_person_id: "driver", passenger_person_id: "child", safety_contact_enabled: false }] };
    if (/insert into safety_alerts/.test(sql)) return { rowCount: 1, rows: [{ id: "alert" }] };
    if (/from guardian_relationships/.test(sql)) return { rowCount: 1, rows: [{ guardian_person_id: "guardian" }] };
    if (/insert into safety_alert_recipients/.test(sql) && params[1] === w.failInsertFor) throw new Error("no row");
    if (/update safety_alert_recipients/.test(sql)) w.notified.push(params[1]);
    if (/insert into audit_events/.test(sql)) w.audits++;
    return { rowCount: 0, rows: [] };
  } });`,
  "@/lib/notification-router": `const w = globalThis.safetyWorld; export const routeNotification = (request) => { w.alerted.push(request.personId); return w.route(request.personId); };`,
};
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(STUBS, specifier)) return { url: `data:text/javascript,${encodeURIComponent(STUBS[specifier])}`, shortCircuit: true };
    if (!specifier.startsWith("@/")) return next(specifier, context);
    const file = new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url);
    return next(existsSync(file) ? file.href : specifier, context);
  },
});
const { triggerSafetyAlert } = await import("../src/lib/safety.ts");

const trigger = () => triggerSafetyAlert({ personId: "child" } as Parameters<typeof triggerSafetyAlert>[0], { rideId: "ride" });
const start = (change: Partial<World> = {}) => Object.assign(world, { route: async () => ({}), failInsertFor: null, alerted: [], notified: [], audits: 0 }, change);
const EVERYONE = ["driver", "guardian", "requester"];

test("everyone in a safety circle is alerted together", async () => {
  let answer = () => {};
  const slow = new Promise<void>((resolve) => { answer = resolve; });
  start({ route: async () => { await slow; return {}; } });
  const triggering = trigger();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([...world.alerted].sort(), EVERYONE);
  answer();
  assert.equal((await triggering).recipientCount, 3);
  assert.deepEqual([...world.notified].sort(), EVERYONE);
  assert.equal(world.audits, 1);
});

test("one person who can't be alerted doesn't stop the others or count as notified", async () => {
  start({ route: async (personId) => { if (personId === "driver") throw new Error("no"); return {}; } });
  await trigger();
  assert.deepEqual([...world.notified].sort(), ["guardian", "requester"]);
  assert.equal(world.audits, 1);
});

test("a failure to record a person is still an error, after the others were alerted", async () => {
  start({ failInsertFor: "requester" });
  await assert.rejects(trigger(), /no row/);
  assert.deepEqual([...world.notified].sort(), ["driver", "guardian"]);
});
