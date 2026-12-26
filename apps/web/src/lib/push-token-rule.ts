/** What an Apple push token looks like. The route that takes one and the sender that puts it in a web address both use this. */
export const PUSH_TOKEN_RULE = { minLength: 64, maxLength: 200, hex: /^[0-9a-f]+$/ };

export function isPushToken(value: string): boolean {
  return value.length >= PUSH_TOKEN_RULE.minLength && value.length <= PUSH_TOKEN_RULE.maxLength && PUSH_TOKEN_RULE.hex.test(value);
}
