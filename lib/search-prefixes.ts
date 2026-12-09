import "server-only";

/**
 * Builds compact prefix tokens for Firestore `array-contains` search.
 * The full normalized value is included so multi-word phrases remain searchable,
 * while individual word prefixes support incremental typing.
 */
export function buildSearchPrefixes(...values: unknown[]): string[] {
  const prefixes = new Set<string>();

  for (const value of values) {
    const normalized = String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
    if (!normalized) continue;

    const addPrefixes = (token: string) => {
      const safe = token.trim();
      if (!safe) return;
      for (let length = 1; length <= Math.min(safe.length, 64); length += 1) {
        prefixes.add(safe.slice(0, length));
      }
    };

    addPrefixes(normalized);
    normalized.split(/[^a-z0-9@._-]+/).forEach(addPrefixes);
  }

  return Array.from(prefixes);
}
