import type { Handlers } from "./types.js";
import { requireInsight } from "../insights.js";

// Обработчики модуля закупок. Бизнес-правила — в core/purchasing.ts и core/reorder.ts.
export const purchasingHandlers: Handlers = {
  purchasePlan: (svc, input,ctx) => { requireInsight(ctx.callerCapabilities,"purchasing"); return svc.purchasing.plan(input,`${ctx.callerPrincipal??"local"}:${ctx.authorityEpoch??0}`); },
  purchasePlanCompare: (svc,input,ctx) => { requireInsight(ctx.callerCapabilities,"purchasing"); return svc.purchasing.comparePlan(input,`${ctx.callerPrincipal??"local"}:${ctx.authorityEpoch??0}`); },
  purchasePlanCreate: (svc,input,ctx) => { requireInsight(ctx.callerCapabilities,"purchasing"); return svc.purchasing.createPlanned(input,`${ctx.callerPrincipal??"local"}:${ctx.authorityEpoch??0}`); },
  purchases: (svc, input) => svc.purchasing.list(input),
  purchase: (svc, input) => svc.purchasing.detail(input.id),
  purchaseSave: (svc, input) => svc.purchasing.save(input),
  purchaseApprove: (svc, input) => svc.purchasing.approve(input.id),
  purchaseReopen: (svc, input) => svc.purchasing.reopen(input.id),
  purchaseSend: (svc, input) => svc.purchasing.send(input.id),
  purchaseReceive: (svc, input) => svc.purchasing.receive(input),
  purchaseCancel: (svc, input) => svc.purchasing.cancel(input.id, input.reason),
  purchaseClose: (svc, input) => svc.purchasing.close(input.id, input.note),
  purchaseDelete: (svc, input) => svc.purchasing.delete(input.id),
  purchaseExport: async (svc, input, ctx) => {
    if (!ctx.file) return null;
    const table = svc.purchasing.exportTable(input.id);
    await svc.excel.write(ctx.file, table.headers, table.rows);
    return ctx.file;
  },
  purchaseReconcile: async (svc, input, ctx) => {
    const { sheet } = svc.excel.getSheet(input.token, input.sheet);
    const result = svc.purchasing.reconcile(input.id, sheet, input.mapping);
    if (input.export && ctx.file) {
      await svc.excel.write(
        ctx.file,
        [
          "Артикул",
          "Название",
          "Результат",
          "Заказано",
          "Принято",
          "В накладной",
          "Цена заказа",
          "Цена в накладной",
          "Строки накладной",
        ],
        result.rows.map((r) => [
          r.sku,
          r.name,
          r.status.join(", "),
          r.ordered / 1000,
          r.received / 1000,
          r.invoiceQty / 1000,
          r.orderPrice / 100,
          r.invoicePrice === null ? "" : r.invoicePrice / 100,
          r.invoiceRows.join(", "),
        ]),
      );
    }
    return result;
  },
  priceCompare: (svc, input) =>
    svc.purchasing.compare(input.search, input.limit),
};
