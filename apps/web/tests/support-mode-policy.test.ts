import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { supportModeBlocks } from "../src/lib/support-mode-policy.ts";

const WRITES = ["POST", "PUT", "PATCH", "DELETE"];

test("Support Mode leaves writes under /api/v1/ alone", () => {
  for (const method of WRITES) {
    assert.equal(supportModeBlocks({ method, pathname: "/api/v1/session" }), false);
    assert.equal(supportModeBlocks({ method, pathname: "/api/v1/auth/verify" }), false);
  }
});

test("Support Mode still blocks every other write", () => {
  for (const method of WRITES) {
    for (const pathname of ["/api/product", "/api/auth/session", "/api/v1", "/api/v10/session", "/api/v1x", "/api/v2/session", "/api//v1/session", "/API/v1/session", "/app/api/v1/session", "/x/api/v1/", "/app/rides", "/"]) {
      assert.equal(supportModeBlocks({ method, pathname }), true, `${method} ${pathname}`);
    }
  }
});

test("reading and ending Support Mode still work", () => {
  for (const method of ["GET", "HEAD", "OPTIONS"]) assert.equal(supportModeBlocks({ method, pathname: "/api/product" }), false);
  assert.equal(supportModeBlocks({ method: "POST", pathname: "/api/admin/support-mode/end" }), false);
  assert.equal(supportModeBlocks({ method: "POST", pathname: "/api/admin/support-mode/end/more" }), true);
});

test("the middleware uses this rule", () => {
  assert.match(fs.readFileSync("src/middleware.ts", "utf8"), /supportModeBlocks\(/);
});
