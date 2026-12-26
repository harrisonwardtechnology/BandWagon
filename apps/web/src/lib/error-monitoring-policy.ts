const UUID="[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** Our tokens are 43 base64url characters. A UUID is only an ID, so a run that is exactly one stays. */
const LONG_RUN=new RegExp(`(?<![a-z0-9_-])(?!${UUID}(?![a-z0-9_-]))[a-z0-9_-]{32,}`,"gi");
/** Database constraint and index names. One of our tokens has no capital, digit or dash about once in 10^16. */
const DATABASE_NAME=/^[a-z_]+$/;
const ONLY_A_UUID=new RegExp(`^${UUID}$`,"i");

/** Whether this is a UUID and nothing else. Its digits can look like a phone number, so it shouldn't be redacted. */
export function isUuid(value:string){return ONLY_A_UUID.test(value);}

export function redactApplicationErrorText(value:string){return value
  .replace(/postgres(?:ql)?:\/\/[^\s]+/gi,"[database-url]")
  .replace(/bearer\s+[a-z0-9._~+/=-]+/gi,"Bearer [redacted]")
  .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,"[email]")
  // Before phones and codes, which would cut a token up and leave the rest of it.
  .replace(/"token"\s*:\s*"[^"]*"?/gi,'"token":"[redacted]"')
  .replace(LONG_RUN,(run)=>DATABASE_NAME.test(run)?run:"[token]")
  .replace(/\+?\d[\d\s().-]{8,}\d/g,"[phone]")
  .replace(/\b\d{6}\b/g,"[code]")
  .replace(/([?&](?:token|code|key|secret|signature)=)[^&\s]+/gi,"$1[redacted]");}
