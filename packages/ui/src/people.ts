/** People as mail writes them, and the marks that tell them apart. */

/** An address as a person writes it, `Dana Ortiz <dana@example.com>` or bare: its parts. */
export function parseAddress(text: string): { name?: string; address: string } {
  const named = /^\s*(.*?)\s*<([^<>]*)>\s*$/.exec(text);
  if (!named) return { address: text.trim() };
  const name = named[1]!.replace(/^"(.*)"$/, "$1").trim();
  return { ...(name && { name }), address: named[2]!.trim() };
}

/** Whether a value is an email address, with or without a name before it. */
export const isAddress = (value: string) =>
  /^[^\s@<>(),;:"]+@[^\s@<>(),;:".]+(\.[^\s@<>(),;:".]+)+$/.test(
    parseAddress(value).address,
  );

/**
 * Values written or pasted in one go, a comma, a semicolon or a line between them; never
 * inside quotes or `<…>`, so `"Ortiz, Dana" <dana@example.com>` stays whole.
 */
export function splitAddresses(text: string) {
  const values: string[] = [];
  let current = "";
  let quoted = false;
  let angled = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (char === "<" && !quoted) angled = true;
    else if (char === ">" && !quoted) angled = false;
    if (!quoted && !angled && /[,;\n\r]/.test(char)) {
      values.push(current);
      current = "";
    } else current += char;
  }
  values.push(current);
  return values.map((value) => value.trim()).filter(Boolean);
}

/**
 * A person's initials: the first and last of their names, or the parts of their address
 * (`dana.ortiz@…` is DO); one letter for one name.
 */
export function initialsOf(name?: string, email?: string) {
  const words = (name ?? "")
    .split(/\s+/)
    .filter((word) => /^\p{L}/u.test(word));
  const parts = words.length
    ? words
    : (email ?? "")
        .split("@")[0]!
        .split(/[._+-]+/)
        .filter((part) => /^\p{L}/u.test(part));
  const first = (word?: string) => (word ? Array.from(word)[0]! : "");
  const letters =
    parts.length > 1 ? first(parts[0]) + first(parts.at(-1)) : first(parts[0]);
  return letters.toLocaleUpperCase() || "?";
}

/** The number of colors in the authors' palette, as the themes give them. */
export const PALETTE = 6;

/** One of the palette's colors, the same for the same address (or name) wherever it shows. */
export function colorOf(key: string) {
  // FNV-1a: small, stable across platforms.
  let hash = 0x811c9dc5;
  for (const char of key.trim().toLowerCase()) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % PALETTE;
}
