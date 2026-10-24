import type {
  TradeTable,
  TradeMapping,
  TradeQuality,
  TradeIssue,
} from "../../shared/trading.js";
import { units, packSizesDiffer } from "./planner.js";
import { calendarDay } from "./dates.js";

/** Diagnose every row before the user makes an explicit decision about conflicts. */
export function inspectTradeData(
  tables: TradeTable[],
  mapping: TradeMapping,
  blankNumbers: "zero" | "reject",
): TradeQuality {
  const result: TradeQuality = {
    records: 0,
    issueCount: 0,
    counts: { duplicate: 0, negative: 0, invalid: 0, missing: 0 },
    issues: [],
    truncated: false,
  };
  const keys = new Map<string, TradeIssue[]>();
  const packs = new Map<string, { size: number; issue: TradeIssue }[]>();
  const add = (issue: TradeIssue) => {
    result.issueCount++;
    result.counts[issue.kind]++;
    if (result.issues.length < 1000) result.issues.push(issue);
    else result.truncated = true;
  };
  for (const t of tables) {
    for (const field of Object.values(mapping).filter(Boolean))
      if (!t.headers.includes(field))
        throw new Error(`Лист «${t.sheet}»: нет столбца «${field}»`);
    const col = (key: keyof TradeMapping) =>
      t.headers.indexOf(mapping[key] ?? "");
    for (let i = 0; i < t.rows.length; i++) {
      result.records++;
      const row = t.rows[i],
        sku = String(row[col("sku")] ?? "").trim(),
        store = String(row[col("store")] ?? "").trim();
      const base = {
        table: t.id,
        row: t.rowNumbers[i],
        file: t.file,
        sheet: t.sheet,
        sku,
        store,
      };
      if (!sku || !store)
        add({
          ...base,
          kind: "missing",
          field: !sku ? mapping.sku : mapping.store,
          value: null,
          detail: "Пустой артикул или магазин",
        });
      else {
        const key = JSON.stringify([sku, store]),
          group = keys.get(key) ?? [];
        group.push({
          ...base,
          kind: "duplicate",
          field: mapping.sku,
          value: sku,
          detail:
            "Повторный снимок артикула в магазине; автоматическое суммирование запрещено",
        });
        keys.set(key, group);
      }
      for (const key of [
        "stock",
        "sales",
        "reserve",
        "incoming",
        "incomingReceived",
        "minimum",
        "maximum",
        "pack",
        "priority",
        "weight",
      ] as const) {
        const c = col(key);
        if (c < 0) continue;
        try {
          const n = units(row[c], mapping[key]!, blankNumbers, true);
          if (key === "pack" && n > 0 && sku) {
            const group = packs.get(sku) ?? [];
            group.push({
              size: n,
              issue: {
                ...base,
                kind: "invalid",
                field: mapping[key]!,
                value: row[c] ?? null,
                detail: `Разная кратность упаковки у артикула ${sku}`,
              },
            });
            packs.set(sku, group);
          }
          if (n < 0)
            add({
              ...base,
              kind: "negative",
              field: mapping[key]!,
              value: row[c] ?? null,
              detail: "Отрицательное значение; перемещения блокируются",
            });
          if (key === "pack" && n === 0)
            add({
              ...base,
              kind: "invalid",
              field: mapping[key]!,
              value: row[c] ?? null,
              detail: "Упаковка должна быть положительной",
            });
        } catch (e) {
          add({
            ...base,
            kind: "invalid",
            field: mapping[key]!,
            value: row[c] ?? null,
            detail: e instanceof Error ? e.message : String(e),
          });
        }
      }
      try {
        if(mapping.incoming){
          const incoming=units(row[col("incoming")],mapping.incoming,blankNumbers);
          const received=mapping.incomingReceived?units(row[col("incomingReceived")],mapping.incomingReceived,blankNumbers):0;
          if(received>incoming)add({...base,kind:"invalid",field:mapping.incomingReceived!,value:row[col("incomingReceived")]??null,detail:`Получено больше ожидаемого: ${sku}/${store}`});
          if(mapping.incomingDate&&incoming>received){
            const native=t.dateCells?.[`${t.rowNumbers[i]}:${col("incomingDate")}`],raw=row[col("incomingDate")];
            try{calendarDay(native&&native.text===raw?native.text.slice(0,10):String(raw??""));}catch{add({...base,kind:"invalid",field:mapping.incomingDate,value:raw??null,detail:`Некорректная дата поступления: ${t.sheet}, строка ${t.rowNumbers[i]}`});}
          }
        }
      } catch { /* Invalid receipt quantities were reported above. */ }
      try {
        const stock = units(row[col("stock")], "stock", blankNumbers, true);
        if (
          col("reserve") >= 0 &&
          units(row[col("reserve")], "reserve", blankNumbers) > stock &&
          stock >= 0
        )
          add({
            ...base,
            kind: "invalid",
            field: mapping.reserve!,
            value: row[col("reserve")] ?? null,
            detail: "Резерв превышает остаток",
          });
        if (
          col("minimum") >= 0 &&
          col("maximum") >= 0 &&
          units(row[col("maximum")], "maximum", blankNumbers) <
            units(row[col("minimum")], "minimum", blankNumbers)
        )
          add({
            ...base,
            kind: "invalid",
            field: mapping.maximum!,
            value: row[col("maximum")] ?? null,
            detail: "Максимум меньше минимума",
          });
      } catch {
        /* Individual invalid fields have already been reported. */
      }
    }
  }
  for (const group of keys.values())
    if (group.length > 1) for (const issue of group) add(issue);
  for (const group of packs.values())
    if (packSizesDiffer(group.map((item) => item.size)))
      for (const item of group) add(item.issue);
  return result;
}
