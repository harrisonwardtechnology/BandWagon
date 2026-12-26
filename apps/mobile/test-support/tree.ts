// Walking the rendered tree, for the tests that check what a screen is made of.
export type Node = { type: string; props: Record<string, any>; children: (Node | string)[] };

export function nodes(root: Node): Node[] {
  return [root, ...root.children.flatMap((child) => (typeof child === "string" ? [] : nodes(child)))];
}

export const flat = (style: unknown): Record<string, unknown> =>
  Object.assign({}, ...[style].flat(Infinity as 1).filter(Boolean));
