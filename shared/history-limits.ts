export const historyPageSize = 100;
export const historyWindowPages = 5;
export const historyWindowSize = historyPageSize * historyWindowPages;

export function getNextHistoryPage(page: { next: number | null }, pages: readonly unknown[]) {
  return pages.length < historyWindowPages ? page.next : null;
}
