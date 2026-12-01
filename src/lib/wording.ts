/** The owner's wording rule: never "Look at what ..." (use "Explore ..."). A safety net for the prompt rule. */
export function noLookAt(text: string): string {
  return text.replace(/\bLook at (what|where|how|why|who|whether)\b/g, "Explore $1").replace(/\blook at (what|where|how|why|who|whether)\b/g, "explore $1").replace(/^Look at\b/, "Explore");
}
