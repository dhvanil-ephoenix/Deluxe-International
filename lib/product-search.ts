export function normalizeProductSearch(value: unknown): string {
  return String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function matchesProductSearch(query: string, ...values: unknown[]): boolean {
  const needle = normalizeProductSearch(query);
  if (!needle) return true;
  const fields = values.map(normalizeProductSearch).filter(Boolean);
  return fields.some((field) => field.includes(needle)) || fields.join(" ").includes(needle);
}

export function matchesProductDocument(query: string, data: Record<string, any>): boolean {
  if (matchesProductSearch(query, data.name, data.category, data.sku, data.finish, data.size, data.unit)) return true;
  return Array.isArray(data.variants) && data.variants.some((v: Record<string, unknown>) =>
    matchesProductSearch(query, data.name, v.name, v.finish, v.size, v.sku, data.category, v.unit)
  );
}
