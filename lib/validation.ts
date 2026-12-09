import { z } from "zod";

export const productImageSchema = z.object({
  secure_url: z.string().url().max(2048),
  public_id: z.string().trim().min(1).max(512),
});

export const variantItemSchema = z
  .object({
    id: z.string().trim().max(128).optional(),
    finish: z.string().trim().min(1, "Finish is required").max(80),
    size: z.string().trim().min(1, "Size is required").max(80),
    sku: z.string().trim().max(100).optional(),
    totalUnits: z.number().int().nonnegative("Total units must be a non-negative whole number"),
    // Optional for backward compatibility with existing products/imports;
    // the Add Product UI requires it for newly created variants.
    buyingPrice: z.number().finite().nonnegative("Buying price must be a non-negative number").optional(),
    netWeightPerUnit: z.number().finite().nonnegative("Net weight must be a non-negative number"),
    grossWeightPerUnit: z.number().finite().nonnegative("Gross weight must be a non-negative number"),
    image: productImageSchema.optional().nullable(),
    active: z.boolean().optional(),
    currentStock: z.number().int().nonnegative().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.grossWeightPerUnit < val.netWeightPerUnit) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["grossWeightPerUnit"],
        message: "Gross weight per unit cannot be less than net weight per unit.",
      });
    }
  });

export const productGroupPayloadSchema = z
  .object({
    id: z.string().trim().max(128).optional(),
    name: z.string().trim().min(1, "Product Name is required").max(160),
    image: productImageSchema.optional().nullable(),
    category: z.string().trim().max(80).optional(),
    variants: z.array(variantItemSchema).min(1, "At least one variant is required"),
  })
  .superRefine((val, ctx) => {
    const comboSet = new Set<string>();
    val.variants.forEach((v, index) => {
      const combo = `${v.finish.trim().toLowerCase()}:::${v.size.trim().toLowerCase()}`;
      if (comboSet.has(combo)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["variants", index, "finish"],
          message: `Duplicate combination "${v.finish}" and "${v.size}" in the same product.`,
        });
      }
      comboSet.add(combo);
    });
  });

export type VariantItemInput = z.infer<typeof variantItemSchema>;
export type ProductGroupPayload = z.infer<typeof productGroupPayloadSchema>;

export const stockMovementSchema = z.object({
  groupId: z.string().trim().min(1, "Product group ID is required"),
  variantId: z.string().trim().min(1, "Variant ID is required"),
  type: z.enum(["in", "out"], { required_error: "Movement type must be 'in' or 'out'" }),
  quantity: z
    .number()
    .int("Quantity must be a whole number")
    .positive("Quantity must be greater than zero"),
  // `sellingAmount` remains the stored total amount and is accepted for
  // backwards compatibility with older Stock Out callers.
  sellingAmount: z.number().finite().nonnegative("Selling amount cannot be negative").optional(),
  sellingPricePerUnit: z.number().finite().nonnegative("Selling price per unit cannot be negative").optional(),
  totalSellingAmount: z.number().finite().nonnegative("Total selling amount cannot be negative").optional(),
  reference: z.string().trim().max(100).optional(),
  note: z.string().trim().max(500).optional(),
  idempotencyKey: z.string().trim().max(128).optional(),
});

export type StockMovementInput = z.infer<typeof stockMovementSchema>;

export const userRoleEnum = z.enum(["admin", "staff"]);

export const createUserSchema = z.object({
  name: z.string().trim().min(1, "Full Name is required").max(100),
  email: z.string().trim().email("Valid email address is required").toLowerCase(),
  password: z
    .string()
    .min(6, "Password must be at least 6 characters")
    .max(100, "Password cannot exceed 100 characters"),
  role: userRoleEnum.default("staff"),
  enabled: z.boolean().default(true),
});

export const updateUserSchema = z.object({
  name: z.string().trim().min(1, "Full Name is required").max(100).optional(),
  role: userRoleEnum.optional(),
  enabled: z.boolean().optional(),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;



export type ImageData = z.infer<typeof productImageSchema>;

export type Product = VariantItemInput & {
  id: string;
  name: string;
  unit?: string;
  category?: string;
  groupId?: string;
  isVariant?: boolean;
  createdAt?: string | Date;
  updatedAt?: string | Date;
  currentStock?: number;
  buyingPrice?: number;
  active?: boolean;
};

export type ProductVariant = Product;

export type ProductGroup = {
  id: string;
  name: string;
  image?: ImageData;
  variants: ProductVariant[];
  variantCount: number;
  currentStock: number;
  combinedStock?: number;
  totalUnits: number;
};

export const appSettingsSchema = z.object({
  // General Settings
  businessName: z.string().trim().min(1, "Business name is required").max(100).default("Deluxe International"),
  logoUrl: z.string().url().max(2048).optional().or(z.literal("")),
  timeZone: z.string().trim().max(60).default("Asia/Kolkata"),
  dateFormat: z.enum(["YYYY-MM-DD", "DD/MM/YYYY", "MM/DD/YYYY", "DD-MMM-YYYY"]).default("DD-MMM-YYYY"),
  weightUnit: z.enum(["kg", "g", "lbs"]).default("kg"),
  defaultPageSize: z.number().int().min(5).max(50).default(10),

  // Inventory Settings
  lowStockThreshold: z.number().int().nonnegative().default(10),
  outOfStockThreshold: z.number().int().nonnegative().default(0),
  allowNegativeStock: z.boolean().default(false),
  requireMovementNote: z.boolean().default(false),

  // Notifications (honest status tracking)
  emailNotificationsEnabled: z.boolean().default(false),
  lowStockAlertEmail: z.string().email().optional().or(z.literal("")),

  // Schema version
  schemaVersion: z.number().int().default(1),
});

export type AppSettings = z.infer<typeof appSettingsSchema>;

export type ImportVariantPayload = {
  finish: string;
  size: string;
  totalUnits: number;
  netWeightPerUnit: number;
  grossWeightPerUnit: number;
  sku?: string;
  imageUrl?: string;
  image?: ImageData;
};

export type ImportGroupPayload = {
  groupKey?: string;
  name: string;
  /** URL for the parent product image. */
  imageUrl?: string;
  image?: ImageData;
  variants: ImportVariantPayload[];
};
