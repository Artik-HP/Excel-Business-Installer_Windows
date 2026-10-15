const ru = {
  lotTitle: "Партии и серийные номера",
  lotCode: "Партия",
  lotSerials: "Серийные номера (через запятую)",
  lotExpiry: "Годен до",
  lotPolicy: "Отбор партий",
  lotFIFO: "FIFO — поступившие раньше",
  lotFEFO: "FEFO — ближайший срок годности",
  lotAlerts: "Только истёкшие и истекающие за 30 дней",
  lotExpired: "Просрочено",
  lotSoon: "Истекает в течение 30 дней",
  lotHelp:
    "Отбор партий не меняет средневзвешенную себестоимость. Продажа просроченных партий блокируется. При поступлении можно указать партию, срок и уникальные серии; при расходе — нужную партию/серии или автоматический отбор.",
  lotHistory: "Движения партии",
  lotSearch: "Поиск: номер партии или серии, артикул, название",
  lotMore: "Показать ещё",
};
const uk: Record<keyof typeof ru, string> = {
  lotTitle: "Партії та серійні номери",
  lotCode: "Партія",
  lotSerials: "Серійні номери (через кому)",
  lotExpiry: "Придатний до",
  lotPolicy: "Відбір партій",
  lotFIFO: "FIFO — отримані раніше",
  lotFEFO: "FEFO — найближчий термін",
  lotAlerts: "Лише прострочені та зі строком до 30 днів",
  lotExpired: "Прострочено",
  lotSoon: "Спливає протягом 30 днів",
  lotHelp:
    "Відбір партій не змінює середньозважену собівартість. Продаж прострочених партій блокується. При надходженні вкажіть партію, термін і серії; при витраті — потрібну партію/серії або автоматичний відбір.",
  lotHistory: "Рух партії",
  lotSearch: "Пошук: номер партії або серії, артикул, назва",
  lotMore: "Показати ще",
};
const en: Record<keyof typeof ru, string> = {
  lotTitle: "Batches and serial numbers",
  lotCode: "Batch",
  lotSerials: "Serial numbers (comma separated)",
  lotExpiry: "Expiry date",
  lotPolicy: "Batch selection",
  lotFIFO: "FIFO — received first",
  lotFEFO: "FEFO — expires first",
  lotAlerts: "Only expired or expiring within 30 days",
  lotExpired: "Expired",
  lotSoon: "Expires within 30 days",
  lotHelp:
    "Physical batch selection preserves weighted-average costing. Sales of expired batches are blocked. Enter batch, expiry and unique serials on receipts; choose a batch/serials or automatic allocation on issues.",
  lotHistory: "Batch movements",
  lotSearch: "Search: batch or serial number, SKU, name",
  lotMore: "Show more",
};
export const lots = { ru, uk, en };
