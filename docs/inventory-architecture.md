# Deluxe Inventory — Low-Read Firestore Architecture Plan

This document establishes the architecture for the Deluxe Inventory Management System built with Next.js 14 App Router, TypeScript, Tailwind CSS, Firebase Firestore, Firebase Admin SDK, and Cloudinary.

---

## 1. Product & Variant Data Model

### Decision: Embedded Variants vs. Separate Variant Documents

| Dimension | Model A: Embedded Variants in Parent Document | Model B: Separate Variant Documents in Subcollections or Flat Collection |
| :--- | :--- | :--- |
| **Document Size Limit** | 1 MB hard limit in Firestore. If a hardware product has 20–60 variants with image metadata, total payload is ~15–40 KB (well within 1 MB). | Multiple documents with duplicate metadata across parents. |
| **Page Load Firestore Reads** | **1 read per product group** (10 groups = exactly 10 reads total). | **1 read per group + N reads per variant** (10 groups with 8 variants each = 90 reads). |
| **Write Consistency** | Atomic atomic updates to group & variants in a single document write without multi-document transactions. | Requires distributed transactions across parent and variant docs. |
| **Filter by Finish/Size** | Uses Firestore `array-contains` / token indexing on parent or lightweight projection. | Direct query per document, but requires complex multi-attribute subcollection indexing. |

### Selected Architecture: Hybrid Canonical Groups

1. **Source of Truth (`products` collection)**:
   - Primary document represents the **Product Group** (or primary variant linked via `groupId`).
   - Fields:
     - `name`: string (e.g., `"DI 1001"`)
     - `groupId`: string (canonical grouping identifier)
     - `image`: `{ secure_url: string, public_id: string }` (shared default thumbnail)
     - `category`: string (optional hardware category)
     - `variants`: Array of variant objects:
       - `id`: string (UUID or stable timestamp ID)
       - `finish`: string (e.g., `"Chrome"`, `"Matte Black"`)
       - `size`: string (e.g., `"Small"`, `"1/2 inch"`)
       - `sku`: string (unique stock keeping unit)
       - `totalUnits`: number (initial units)
       - `currentStock`: number (live available balance)
       - `netWeightPerUnit`: number (kg, 3 decimals)
       - `grossWeightPerUnit`: number (kg, 3 decimals)
       - `image`: `{ secure_url: string, public_id: string }` (optional variant-specific image)
       - `active`: boolean
     - `variantFinishes`: string[] (e.g., `["chrome", "matte black"]` for exact Firestore array queries)
     - `variantSizes`: string[] (e.g., `["small", "1/2 inch"]` for exact Firestore array queries)
     - `searchGrams`: string[] (tokenized search grams for prefix and keyword matching)
     - `totalVariants`: number
     - `combinedStock`: number (sum of each variant's live `currentStock`; never summed with `totalUnits`)
     - `createdAt`: Timestamp
     - `updatedAt`: Timestamp

2. **Why this model guarantees lowest Firestore reads**:
   - Loading 10 product groups on the Products page requires **exactly 10 document reads** (plus 1 lookahead document for the next cursor).
   - Zero additional variant reads are needed because the variants are already co-located with the parent group.
   - It guarantees that only actual, recorded Finish × Size combinations exist; non-existent combinations are never created or assumed.

---

## 2. Server-Side Cursor Pagination & Filtering

### Pagination Rules
- **Batch Limit**: Strictly 10 product groups per request (`limit(11)` to evaluate `hasNextPage` without an extra read).
- **Cursor Mechanism**:
  - Uses `startAfter(lastDocSnapshot)` based on a deterministic compound sort: `orderBy("name", "asc").orderBy("__name__", "asc")`.
  - Never uses `offset()` (in Firestore, `offset(50)` still reads and bills all 50 skipped documents).
- **Session Cursor Stack**:
  - The client UI maintains a simple session history array `[cursor_page_1, cursor_page_2, ...]` to allow backwards navigation (`Previous`) with 0 redundant reads.
  - Reset to page 1 and empty cursor stack whenever search terms, finishes, or sizes change.

### Server-Side Filtering & Search
- **Name Search**: Prefix range matching (`where("name", ">=", q).where("name", "<=", q + "\uf8ff")`) or `array-contains` on `searchGrams`.
- **Finish Filter**: `where("variantFinishes", "array-contains", selectedFinish.toLowerCase())`.
- **Size Filter**: Combined filter with Firestore composite index (`variantFinishes` + `name` or `variantSizes` + `name`).
- No client-side collection downloading; all filters execute strictly on the server query.

---

## 3. Low-Read Inventory State & Summary Projections

To maintain maximum read efficiency and near-instant load times:

### 1. Catalog & Aggregate Counters (`metadata/product_counts`)
- Stored in a single document: `metadata/product_counts`
  - `totalGroups`: number
  - `totalVariants`: number
  - `updatedAt`: Timestamp
- **Cost**: Exactly **1 document read**.
- **Alternative**: Firestore `count()` aggregation query (costs 1 read per 1,000 index entries, but still consumes quota on every page refresh).
- Reading `metadata/product_counts` allows the UI to display authentic totals without querying or counting the whole collection on every page load.

### 2. Dashboard KPI Summary (`metadata/dashboard_summary`)
- Stored in a single document: `metadata/dashboard_summary`
  - `totalProducts`: number
  - `availableStock`: number
  - `boxEntries`: number
  - `netWeightTotal`: number
  - `grossWeightTotal`: number
  - `activeShipments`: number
  - `updatedAt`: Timestamp
- **Dashboard Load Cost**: Exactly **1 document read** for all 6 KPIs, instead of reading hundreds of product docs to aggregate weights and stock in memory.

### 3. Recent Activity Log (`inventory_movements`)
- Logged on stock transactions (Received, Dispatched/Sale, Adjustment, Initial).
- Query: `db.collection("inventory_movements").orderBy("timestamp", "desc").limit(10)`
- **Cost**: Exactly **10 document reads** for the latest events.

---

## 4. Cache Invalidation & Stock Mutex Rules

1. **Transactional Stock Writes**:
   - Every movement (e.g. Sale, Stock In) runs in a Firestore `runTransaction`.
   - The transaction atomically updates:
     1. The product document (adjusting `currentStock` of the specific variant and the parent's `combinedStock`).
     2. Appends an audit document to `inventory_movements`.
     3. Increments/decrements summary counters in `metadata/dashboard_summary` using `FieldValue.increment(...)`.
    - Product and variant edits apply unit changes to live variant balances, then update the parent `combinedStock` and dashboard `availableStock` by the same aggregate delta in the transaction.
2. **Read-Through Caching**:
   - In-memory server cache (`server-cache.ts`) caches static configuration or short-lived metadata with explicit TTL (e.g., 60 seconds).
   - **Rule**: Mutable live stock balances are NEVER cached without an explicit invalidation trigger (`inventory-updated` event) to prevent showing stale or negative stock.

---

## 5. Cost Transparency: Expected Firestore Reads

| Operation / Page | Direct Reads (Guaranteed) | Extra Validation / Lookahead | Total Expected Reads |
| :--- | :--- | :--- | :--- |
| **Products Page Load (10 groups)** | 10 product docs | 1 cursor check + 1 metadata count | **12 reads** |
| **Products Next Page Navigation** | 10 product docs | 1 cursor check (0 count reads) | **11 reads** |
| **Products Filter (Finish/Size)** | Matches up to 10 docs | 1 cursor lookahead | **≤ 11 reads** |
| **Admin Dashboard Load** | 1 summary doc (`dashboard_summary`) | 5–10 recent activity docs | **6–11 reads** |
| **Stock Movement Mutation (Write)** | 1 read (stock check in tx) + 3 writes | 0 additional queries | **1 read, 3 writes** |

*Note: Without this architecture, a typical un-optimized app downloading 500 products to calculate totals and filter client-side would consume **500+ reads per page refresh**.*

---

## 6. Recommended Incremental Implementation Sequence

1. **Stage 1 (Current)**: Architecture & Group Model Specification (`docs/inventory-architecture.md`).
2. **Stage 2 (Next)**: Group Schema Alignment & Validation Helpers (Align `validation.ts` and `products-server.ts` to support embedded variant groups with `variantFinishes`/`variantSizes` token arrays).
3. **Stage 3**: Add / Edit Product Group Dialog (Modal supporting multi-variant creation with Cloudinary image upload and atomic transaction).
4. **Stage 4**: Inventory Movement Ledger (`inventory_movements` collection + Stock In / Stock Out recording).
5. **Stage 5**: Dashboard Metadata & Real-Time Projections (`metadata/dashboard_summary` hookup to display live KPIs with 1 read).
6. **Stage 6**: Bulk Product Import & Excel Export with validation fence.
