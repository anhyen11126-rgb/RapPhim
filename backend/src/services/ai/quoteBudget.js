export function readBudgetScope(text) {
  const tickets = /\b(?:chi|rieng|only|just|separate)\s+(?:(?:tinh|cho|phan|tien|for|the)\s+)*(?:ve|tickets?)\b/.test(text);
  const concessions = /\b(?:chi|rieng|only|just|separate)\s+(?:(?:tinh|cho|phan|tien|for|the)\s+)*(?:combo|bap nuoc|concessions|snacks?)\b/.test(text);
  const total = /\b(?:ca ve va|tron goi|ca chuyen|total trip|tickets and (?:snacks|popcorn|combos?)|including (?:tickets|snacks|popcorn))\b/.test(text);
  if (total || tickets && concessions) return 'TOTAL';
  if (tickets) return 'TICKETS';
  if (concessions) return 'CONCESSIONS';
  return null;
}

export function budgetedAmount(scope, ticketTotal, comboTotal) {
  if (scope === 'TICKETS') return ticketTotal;
  if (scope === 'CONCESSIONS') return comboTotal;
  return ticketTotal + comboTotal;
}

export const budgetScopeLabel = scope => scope === 'TICKETS' ? 'tiền vé' :
  scope === 'CONCESSIONS' ? 'bắp nước' : 'cả chuyến';
