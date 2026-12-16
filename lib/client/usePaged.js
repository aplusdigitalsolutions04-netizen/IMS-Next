"use client";
import { useState } from "react";

// Page-by-page view of a list already in memory (search and filters applied before it). Works with components/common/Pagination.jsx:
//
//   const pg = usePaged(filteredRows, { size: 10, resetKey: search });
//   pg.rows            the rows of the current page
//   pg.offset          number of rows before this page: the row number shown is pg.offset + index + 1
//   <Pagination currentPage={pg.page} pageSize={pg.pageSize} totalRecords={pg.total} onPageChange={pg.setPage} onPageSizeChange={pg.setPageSize} />
//
// resetKey: when it changes (the search text, a filter ...) the list goes back to page 1.
export function usePaged(list, { size = 10, resetKey = "" } = {}) {
  const [st, setSt] = useState({ page: 1, size, key: resetKey });
  const pageSize = st.size;
  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const wanted = st.key === resetKey ? st.page : 1;
  const page = Math.min(Math.max(1, wanted), totalPages);
  const offset = (page - 1) * pageSize;
  return {
    rows: list.slice(offset, offset + pageSize),
    offset, page, pageSize, total, totalPages,
    setPage: (n) => setSt({ page: n, size: pageSize, key: resetKey }),
    setPageSize: (n) => setSt({ page: 1, size: n, key: resetKey }),
  };
}
