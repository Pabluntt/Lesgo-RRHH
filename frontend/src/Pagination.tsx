export const PAGE_SIZE = 10

/** Devuelve la página actual (ajustada si el total bajó) y los elementos que le corresponden. */
export function paginate<T>(items: T[], page: number, pageSize = PAGE_SIZE) {
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  return { currentPage, totalPages, pageItems: items.slice((currentPage - 1) * pageSize, currentPage * pageSize) }
}

export default function Pagination({ total, page, onChange, pageSize = PAGE_SIZE }: { total: number; page: number; onChange: (page: number) => void; pageSize?: number }) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const currentPage = Math.min(page, totalPages)
  const first = total ? (currentPage - 1) * pageSize + 1 : 0
  const last = Math.min(currentPage * pageSize, total)
  return <div className="table-pagination">
    <span>Mostrando {first}–{last} de {total}</span>
    {totalPages > 1 && <div className="pagination-buttons">
      <button type="button" disabled={currentPage === 1} onClick={() => onChange(currentPage - 1)} aria-label="Página anterior">‹</button>
      {Array.from({ length: totalPages }, (_, index) => index + 1).map(number => <button type="button" key={number} className={number === currentPage ? 'active' : ''} aria-current={number === currentPage ? 'page' : undefined} onClick={() => onChange(number)}>{number}</button>)}
      <button type="button" disabled={currentPage === totalPages} onClick={() => onChange(currentPage + 1)} aria-label="Página siguiente">›</button>
    </div>}
  </div>
}
