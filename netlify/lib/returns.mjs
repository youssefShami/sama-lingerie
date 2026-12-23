// Customer returns. The original sale or order lines never change; each return is its own record.
import { restock } from './commerce.mjs';

/** Units of each line already returned. */
export function returnedUnits(returns) {
  const units = new Map();
  for (const entry of returns) for (const line of entry.lines) units.set(line.index, (units.get(line.index) || 0) + line.qty);
  return units;
}
export const refunded = (returns) => returns.reduce((total, entry) => total + entry.refundCents, 0);

/** Validate a return against `lines` ({ id, name, option, size, color, qty, totalCents }) and put units back in stock. */
export function makeReturn(state, lines, previous, input, actor, now = new Date()) {
  const already = returnedUnits(previous);
  const accepted = [];
  let maximum = 0;
  for (const { index, qty } of input.lines) {
    const line = lines[index];
    const before = already.get(index) || 0;
    if (!line || qty > line.qty - before) return { error: 'Some of these items were already returned. Refresh and try again.', status: 409 };
    // Split by running totals so that returning units one by one refunds exactly what was paid.
    const value = Math.round(line.totalCents * (before + qty) / line.qty) - Math.round(line.totalCents * before / line.qty);
    maximum += value;
    accepted.push({ index, qty, line, value });
  }
  if (input.refundCents > maximum) return { error: 'The refund is more than was paid for these items.', status: 400, maximum };
  const record = {
    id: input.requestId, createdAt: now.toISOString(), by: actor.username, staffId: actor.staffId,
    refundCents: input.refundCents, reason: input.reason,
    lines: accepted.map(({ index, qty, line, value }) => ({
      index, id: line.id, name: line.name, ...(line.option ? { option: line.option } : {}), qty, valueCents: value,
      restocked: input.restock && restock(state, line, qty)
    }))
  };
  return { record };
}
