function compareDocumentIds(left, right) {
  const leftCharacters = Array.from(left, (character) => character.codePointAt(0));
  const rightCharacters = Array.from(right, (character) => character.codePointAt(0));
  const sharedLength = Math.min(leftCharacters.length, rightCharacters.length);
  for (let index = 0; index < sharedLength; index += 1) {
    if (leftCharacters[index] !== rightCharacters[index]) {
      return leftCharacters[index] - rightCharacters[index];
    }
  }
  return leftCharacters.length - rightCharacters.length;
}

export function sortProductRecordsByDocumentId(records) {
  return [...records].sort((left, right) => compareDocumentIds(left.id, right.id));
}

export function groupProductRecords(records) {
  records = sortProductRecordsByDocumentId(records);
  const parents = new Map();
  const findParent = (key) => {
    const parent = parents.get(key);
    if (!parent) {
      parents.set(key, key);
      return key;
    }
    if (parent === key) return key;
    const root = findParent(parent);
    parents.set(key, root);
    return root;
  };

  for (const record of records) {
    const parentId = typeof record.groupId === "string" && record.groupId.trim()
      ? record.groupId.trim()
      : record.id;
    const parentKey = `parent:${parentId}`;
    const normalizedName = typeof record.name === "string"
      ? record.name.trim().replace(/\s+/g, " ").toLowerCase()
      : "";
    findParent(parentKey);
    if (!normalizedName) continue;
    const nameKey = `name:${normalizedName}`;
    const parentRoot = findParent(parentKey);
    const nameRoot = findParent(nameKey);
    if (parentRoot !== nameRoot) {
      const [root, child] = parentRoot.localeCompare(nameRoot) <= 0
        ? [parentRoot, nameRoot]
        : [nameRoot, parentRoot];
      parents.set(child, root);
    }
  }

  const groups = new Map();
  for (const record of records) {
    const parentId = typeof record.groupId === "string" && record.groupId.trim()
      ? record.groupId.trim()
      : record.id;
    const root = findParent(`parent:${parentId}`);
    const group = groups.get(root) ?? [];
    group.push(record);
    groups.set(root, group);
  }

  return [...groups.entries()].map(([id, variants]) => ({ id, variants }));
}
