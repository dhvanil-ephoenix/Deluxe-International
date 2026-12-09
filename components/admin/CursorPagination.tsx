"use client";

import { NumberedPagination, PaginationProps } from "./NumberedPagination";

export type CursorPaginationProps = PaginationProps & {
  totalGroupsCount?: number;
  totalVariantsCount?: number;
};

/**
 * Backward-compatible wrapper forwarding to the unified NumberedPagination component.
 */
export function CursorPagination({
  currentPage,
  hasNextPage,
  hasPrevPage,
  totalGroupsCount,
  totalVariantsCount,
  itemsPerPage = 10,
  currentCount,
  onPageChange,
  onNext,
  onPrev,
  onPageSizeChange,
  pageSizeOptions,
  disabled = false,
  itemLabel = "products",
  extraLabel,
}: CursorPaginationProps) {
  return (
    <NumberedPagination
      currentPage={currentPage}
      totalRecords={totalGroupsCount}
      itemsPerPage={itemsPerPage}
      currentCount={currentCount}
      hasNextPage={hasNextPage}
      hasPrevPage={hasPrevPage}
      onPageChange={onPageChange}
      onNext={onNext}
      onPrev={onPrev}
      onPageSizeChange={onPageSizeChange}
      pageSizeOptions={pageSizeOptions}
      disabled={disabled}
      itemLabel={itemLabel}
      extraLabel={extraLabel}
    />
  );
}
