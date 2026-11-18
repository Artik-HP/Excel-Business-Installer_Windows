import { scaled } from "../core/numbers";

type DraftLine = { product: string; qty: string; price: string; batch?: string; expiry?: string; serials?: string };
type ReceiptIssue = {
  key: "stReceiptSerialCount" | "stReceiptSerialRepeat" | "stReceiptBatchExpiry" | "stReceiptDifferentCost";
  rows: number[];
};

export function receiptDraftIssues(lines: DraftLine[], costs: ReadonlyMap<string, number>): ReceiptIssue[] {
  const issues: ReceiptIssue[] = [];
  const serialRows = new Map<string, number[]>();
  const batches = new Map<string, { rows: number[]; dates: Set<string> }>();
  const products = new Map<string, { rows: number[]; prices: Set<number> }>();
  for (const [index, line] of lines.entries()) {
    if (!line.product) continue;
    const row = index + 1;
    const serials = (line.serials ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (serials.length) {
      try {
        if (scaled(line.qty, 3) !== serials.length * 1000) issues.push({ key: "stReceiptSerialCount", rows: [row] });
      } catch { /* The form validates malformed quantities separately. */ }
      for (const serial of serials) {
        const key = JSON.stringify([line.product, serial]);
        const found = serialRows.get(key) ?? [];
        found.push(row);
        serialRows.set(key, found);
      }
    } else {
      const key = JSON.stringify([line.product, line.batch?.trim() ?? ""]);
      const found = batches.get(key) ?? { rows: [], dates: new Set<string>() };
      found.rows.push(row);
      found.dates.add(line.expiry ?? "");
      batches.set(key, found);
    }
    try {
      const price = line.price ? scaled(line.price, 2) : costs.get(line.product);
      if (price === undefined) continue;
      const found = products.get(line.product) ?? { rows: [], prices: new Set<number>() };
      found.rows.push(row);
      found.prices.add(price);
      products.set(line.product, found);
    } catch { /* The form validates malformed prices separately. */ }
  }
  for (const rows of serialRows.values()) {
    if (rows.length > 1) issues.push({ key: "stReceiptSerialRepeat", rows: [...new Set(rows)] });
  }
  for (const { rows, dates } of batches.values()) {
    if (dates.size > 1) issues.push({ key: "stReceiptBatchExpiry", rows });
  }
  for (const { rows, prices } of products.values()) {
    if (prices.size > 1) issues.push({ key: "stReceiptDifferentCost", rows });
  }
  return issues;
}
