"use client";
import React from "react";
import CommonPagination from "@/components/common/Pagination";

export const PAGE_SIZES = [10, 25, 50, 100];

// The Contract Groups tables keep calling this with total / page / onPage; it now draws the same bar as every other list.
export default function Pagination({ total, page, pageSize, onPage, onPageSize }) {
  return (
    <CommonPagination
      currentPage={page}
      pageSize={pageSize}
      totalRecords={total}
      onPageChange={onPage}
      onPageSizeChange={onPageSize}
      pageSizes={PAGE_SIZES}
    />
  );
}
