/**
 * Utility functions to sanitize Firestore document data and variant objects.
 *
 * Firestore does NOT permit `undefined` as a field value anywhere in a document.
 * Attempting to write an object containing `undefined` causes:
 * `Value for argument "data" is not a valid Firestore document. Cannot use "undefined" as a Firestore value.`
 *
 * These helpers guarantee all `undefined` fields are safely omitted while preserving
 * valid values, including `null`, `false`, `0`, `""`, Dates, and non-empty arrays.
 */

/**
 * Recursively removes all object keys whose values are strictly `undefined`.
 * Leaves `null`, `false`, `0`, `""`, Dates, and arrays intact.
 */
export function removeUndefinedFields<T extends Record<string, any>>(obj: T): T {
  if (!obj || typeof obj !== "object" || obj instanceof Date) {
    return obj;
  }

  const result: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      result[key] = value.map((item) =>
        item !== null && typeof item === "object" && !(item instanceof Date)
          ? removeUndefinedFields(item)
          : item
      );
    } else if (value !== null && typeof value === "object" && !(value instanceof Date)) {
      result[key] = removeUndefinedFields(value);
    } else {
      result[key] = value;
    }
  }
  return result as T;
}

/**
 * Sanitizes a variant object before saving to Firestore:
 * - Omit `sku` completely when it is undefined, null, or empty string.
 * - Preserve valid `sku` string when provided.
 * - Normalize `image` to a valid object or `null` (never `undefined`).
 * - Default `active` to true if not specified.
 * - Clean any other optional undefined fields.
 */
export function sanitizeVariantForFirestore(v: any, fallbackId?: string): Record<string, any> {
  if (!v || typeof v !== "object") {
    return {};
  }

  const result: Record<string, any> = {
    ...v,
  };

  // Ensure stable variant ID
  if (!result.id && fallbackId) {
    result.id = fallbackId;
  }

  // SKU handling: omit field when undefined, null, or empty string
  if (typeof result.sku === "string" && result.sku.trim() !== "") {
    result.sku = result.sku.trim();
  } else {
    delete result.sku;
  }

  // Image handling: normalize undefined to null
  if (result.image && result.image.secure_url) {
    result.image = {
      secure_url: result.image.secure_url,
      public_id: result.image.public_id || "image",
    };
  } else if (result.image === undefined) {
    result.image = null;
  }

  if (result.active === undefined) {
    result.active = true;
  }

  return removeUndefinedFields(result);
}
