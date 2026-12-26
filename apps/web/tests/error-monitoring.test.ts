import assert from "node:assert/strict";
import test from "node:test";
import { redactApplicationErrorText } from "../src/lib/error-monitoring-policy.ts";

test("application error envelopes redact common secrets and personal contacts",()=>{
  const value=redactApplicationErrorText("user@example.com +1 (469) 555-1212 code 123456 Bearer abc.def? token=x postgres://user:pass@db/prod?ssl=true");
  assert.equal(value.includes("user@example.com"),false);
  assert.equal(value.includes("555-1212"),false);
  assert.equal(value.includes("123456"),false);
  assert.equal(value.includes("abc.def"),false);
  assert.equal(value.includes("user:pass"),false);
});

// 43 base64url characters, like the ones we issue, with digit runs the phone and code rules would cut up.
const sessionToken="AbC-1234567890_xYz482913QrStUvWxYz0aBcDeFgH";

test("an app session token is redacted, bare or as JSON",()=>{
  assert.equal(sessionToken.length,43);
  for(const text of [sessionToken,`sign-in failed (${sessionToken})`,JSON.stringify({token:sessionToken}),JSON.stringify(JSON.stringify({token:sessionToken}))]){
    const value=redactApplicationErrorText(text);
    for(let i=0;i+8<=43;i++)assert.equal(value.includes(sessionToken.slice(i,i+8)),false,value);
  }
  assert.equal(redactApplicationErrorText('{"token":"short-one","screen":"rides"}'),'{"token":"[redacted]","screen":"rides"}');
  assert.equal(redactApplicationErrorText('{"Token" : "cut off'),'{"token":"[redacted]"');
});

test("runs of 32 characters or more are redacted, and shorter ones and UUIDs aren't",()=>{
  assert.equal(redactApplicationErrorText(`id ${"aB".repeat(16)}.`),"id [token].");
  assert.equal(redactApplicationErrorText(`id ${"aB".repeat(15)}a.`),`id ${"aB".repeat(15)}a.`);
  const uuid="ab12cd34-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
  assert.equal(redactApplicationErrorText(`/app/rides/${uuid}`),`/app/rides/${uuid}`);
  assert.equal(redactApplicationErrorText(`${uuid}${uuid}`),"[token]");
});

test("what a website report needs is left alone",()=>{
  for(const text of ["/rides/r_abc123","TypeError: Cannot read properties of undefined (reading 'token')","    at onClick (https://bandwagon.club/_next/static/chunks/app/app/settings/security/page-1a2b3c4d5e6f7a8b.js:1:2345)"])
    assert.equal(redactApplicationErrorText(text),text);
});

test("long database constraint names stay readable, and a token doesn't",()=>{
  for(const name of ["driver_org_settings_route_deviation_check","driver_org_settings_route_extra_minutes_check"]){
    assert.ok(name.length>=32);
    const text=`new row for relation "driver_organization_settings" violates check constraint "${name}"`;
    assert.equal(redactApplicationErrorText(text),text);
  }
  assert.equal(redactApplicationErrorText(`"driver_org_settings_route_deviation_check" ${sessionToken}`),'"driver_org_settings_route_deviation_check" [token]');
  // Only lowercase letters and underscores make a name. A capital, a digit or a dash could be a token's.
  for(const one of ["A","7","-"])assert.equal(redactApplicationErrorText(`${"abcdef_".repeat(6)}${one}`),"[token]");
});
