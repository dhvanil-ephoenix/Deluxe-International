type ProductRecord = {
  id: string;
  groupId?: unknown;
  name?: unknown;
};

export function groupProductRecords<T extends ProductRecord>(
  records: T[],
): Array<{ id: string; variants: T[] }>;
