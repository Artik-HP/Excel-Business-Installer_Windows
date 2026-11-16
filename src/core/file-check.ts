import path from "node:path";
import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { fileCheckActions, type FileCheck } from "../shared/file-check.js";
import type { Service } from "./service.js";
import { readAttachment } from "./assistant/attachments.js";
import { ExcelEngine } from "./excel.js";
import { autoMapping } from "./table/aliases.js";
import { readTableFile, openRowStream } from "./table/formats.js";
import { describeFile } from "./table/session.js";
import { openTradeFiles } from "./trading/workbook.js";

const handles = new WeakMap<Service, Map<string, string>>();
export async function checkFile(svc: Service, input: z.output<typeof fileCheckActions.filePreflight>, selected?: string): Promise<FileCheck | null> {
  let files = handles.get(svc);
  if (!files) handles.set(svc, files = new Map());
  const token = selected ? randomUUID() : input.token!;
  const file = selected ?? files.get(token);
  if (!file) { if (input.token) throw new Error("Выберите файл повторно"); return null; }
  if (selected) { if (files.size >= 10) files.delete(files.keys().next().value!); files.set(token, file); }
  const result: FileCheck = { token, name: path.basename(file), operation: input.operation, status: "ready", checks: [], sheets: [], mapping: input.mapping ?? {}, scope: "Проверка только читает файл локально. Она не импортирует данные и не отправляет содержимое модели. Изменение файла после проверки потребует новой проверки при операции." };
  const pass = (text: string, next: string) => result.checks.push({ ok: true, text, next, topic: "fileCheck" });
  const observedCells = new Set<string>();
  try {
    const options = { encoding: input.encoding, delimiter: input.delimiter, cellInfo: (info: { sheet: string; address: string; kind: string; value: string }) => {
      const key = `${info.sheet}:${info.address}`;
      if (info.kind === "formula-empty" && result.checks.length < 30 && !observedCells.has(key)) { observedCells.add(key); result.checks.push({ ok: true, sheet: info.sheet, cell: info.address, text: "Формула с сохранённым пустым текстовым результатом: это не число 0 и не ошибка Excel.", next: "Для обязательной числовой роли заполните корректный результат или измените сопоставление; при чтении значение остаётся пустым.", topic: "empty" }); }
    } };
    if (input.operation === "attachment") {
      const attachment = await readAttachment(file);
      pass(`Формат ${path.extname(file).toUpperCase()}, размер не превышает 10 МБ, файл читается как ${attachment.kind === "table" ? "таблица" : "текст"}. ${attachment.truncated ? "Вложение будет сокращено до лимита чата." : "Текст помещается в лимит вложения."}`, "Прикрепите файл к сообщению. Содержимое будет передано модели только после отправки сообщения. Объединённые ячейки и коды ошибок при этом чтении допускаются; для изменения и импорта действуют строгие требования.");
      return result;
    }
    if (input.operation === "transfer") {
      const info = await describeFile(token, file, options);
      result.sheets = info.sheets.map(s => ({ name: s.name, headers: s.headers }));
      const names = input.sheet ? [input.sheet] : info.sheets.map(s => s.name);
      for (const name of names) {
        const stream = await openRowStream(file, { ...options, sheet: name });
        let count = 0;
        for await (const row of stream.rows) { if (row) count++; }
        pass(`Лист «${name}»: прочитаны заголовки и ${count} строк потоком.`, "Укажите источник, приёмник, ключи и правила в конструкторе, затем проверьте полный план переноса.");
      }
      result.status = "conditional";
      pass("Чтение источника прошло. Пригодность приёмника, сопоставления и плана здесь не проверялась.", "В конструкторе переноса выполните предпросмотр с реальным приёмником; только он проверит полный набор условий.");
      return result;
    }
    if (input.operation === "trade") {
      const session = await openTradeFiles([file]);
      result.sheets = session.tables.map(t => ({ name: t.sheet, headers: t.headers }));
      pass("Файл проходит штатное открытие торгового модуля с его лимитами и проверкой структуры.", "В торговом модуле выберите таблицы, роли колонок и правила; выполните проверку качества и предпросмотр. Открытие само по себе не подтверждает пригодность расчёта.");
      result.status = "conditional"; return result;
    }
    const read = await readTableFile(file, options);
    result.sheets = read.sheets.map(s => ({ name: s.name, headers: s.headers, headerRow: s.headerRow }));
    const sheet = read.sheets.find(s => s.name === input.sheet) ?? (!input.sheet ? read.sheets[0] : undefined);
    if (!sheet) throw new Error("Лист не найден или книга пуста");
    pass(`Формат ${read.format.toUpperCase()}, лист «${sheet.name}», заголовки в строке ${sheet.headerRow ?? 1}: чтение прошло строгие проверки.`, "Проверьте выбранный лист и смысл заголовков.");
    for (const warning of read.warnings) pass(warning, "Учитывайте это ограничение при выборе формата результата.");
    if (["catalog", "stock", "sales"].includes(input.operation)) {
      result.mapping = input.mapping ?? autoMapping(sheet.headers);
      const engine = new ExcelEngine(svc.ledger);
      const opened = await engine.open(file, undefined, options);
      const mode = input.operation as "catalog" | "stock" | "sales";
      const { validation } = engine.plan({ token: opened.token, sheet: sheet.name, mapping: result.mapping, mode, store: input.store, policy: input.policy });
      for (const error of validation.errors.slice(0, 30)) { const reason = importReason(error.message); result.checks.push({ ok: false, text: reason, sheet: sheet.name, row: error.row, next: remedy(reason), topic: "fileCheck" }); }
      if (validation.errors.length) { result.status = "blocked"; pass(`Проверено ${validation.count} строк; ошибок: ${validation.errors.length}. Показаны первые 30.`, "Исправьте указанные строки в копии файла и повторите проверку."); }
      else if (validation.duplicate) { result.status = "blocked"; result.checks.push({ ok: false, text: "Этот импорт уже проведён", next: "Проверьте историю импортов. Повторная проводка тех же данных не требуется.", topic: "fileCheck" }); }
      else pass(`Сопоставление и ${validation.count} строк прошли штатную проверку импорта.`, "Откройте файл в разделе Excel, проверьте тот же лист и сопоставление. Импорт запускается отдельной кнопкой и снова проверяет данные.");
    } else if (input.operation === "preserve") {
      if (read.format !== "xlsx") throw new Error("Сохранение оформления исходного пакета доступно только для XLSX в помощнике");
      result.status = "conditional";
      pass("XLSX читается строго. Это предварительная проверка структуры; конкретные изменения ещё не заданы.", "При изменении через помощник выберите сохранение оформления. Предпросмотр проверит конкретные адреса и допустимость правки; преобразования таблиц могут требовать сохранения только значений.");
    } else pass("Таблицу можно открыть для просмотра или редактирования рабочей копии.", "Исходник не меняется при открытии. Редактор экспортирует значения и сохранённые результаты формул; полное оформление исходника не обещается.");
  } catch (e) {
    result.status = "blocked";
    const message = e instanceof Error ? e.message : "Чтение не завершено";
    const cell = message.match(/(?:ячейк[аеуи]?|cell)\s*[«"']?([A-Z]{1,3}[1-9]\d*)/i)?.[1];
    result.checks.push({ ok: false, text: message, next: remedy(message), topic: /сопостав|поле:/i.test(message) ? "column" : "fileCheck", ...(cell ? { cell } : {}) });
  }
  return result;
}
function importReason(message: string) {
  if (!message.startsWith("[")) return message;
  try {
    const issues = JSON.parse(message) as { code: string; path?: string[]; minimum?: number; maximum?: number; expected?: string; origin?: string }[];
    if (!Array.isArray(issues) || !issues.length) return message;
    const labels: Record<string, string> = { sku: "Артикул", name: "Название", price: "Розничная цена", cost: "Себестоимость", minimum: "Минимум", barcode: "Штрихкод", tax: "Налог", unit: "Единица измерения" };
    return issues.map(i => {
      const field = i.path?.map(p => labels[p] ?? p).join(" / ") || "строка";
      const detail = i.code === "too_small" ? `значение меньше допустимого минимума ${i.minimum}` : i.code === "too_big" ? `${i.origin === "string" ? "длина текста" : "значение"} превышает максимум ${i.maximum}` : i.code === "invalid_type" ? `требуется ${i.expected === "number" ? "число" : i.expected === "string" ? "текст" : "значение допустимого типа"}` : "значение не соответствует требованиям формата";
      return `Поле «${field}»: ${detail}.`;
    }).join(" ");
  } catch { return message; }
}
function remedy(message: string) {
  if (/сопостав|поле:/i.test(message)) return "Назначьте обязательную роль реальному столбцу в сопоставлении и повторите проверку. Для просмотра можно выбрать «Чтение вложения AI-чата».";
  if (/магазин/i.test(message)) return "Выберите активный магазин для остатков или продаж, затем повторите проверку.";
  if (/объедин/i.test(message)) return "В копии книги разъедините ячейки указанной области и заполните заголовки. Для чтения без изменения доступно вложение AI-чата.";
  if (/формул|#REF|#N\/A|#VALUE|#DIV/i.test(message)) return "Откройте копию в Excel, исправьте указанную ошибку и пересчитайте книгу. Для чтения ошибки как текста выберите вложение AI-чата.";
  if (/поле|отриц|количеств|числ|SKU|дат|штрихкод|единиц|каталог/i.test(message)) return "Исправьте указанное значение или сопоставление в копии файла. Пусто не означает ноль; нулевое значение вводите явно, а отрицательное число допустимо только по правилам выбранной операции.";
  if (/лимит|размер|МБ|строк/i.test(message)) return "Уменьшите объём копии или выберите потоковый конструктор переноса для большого XLSX/CSV. Лимиты инструментов различаются.";
  if (/защищ|парол/i.test(message)) return "Откройте книгу штатным способом и снимите защиту в разрешённой для обработки копии.";
  if (/кодиров/i.test(message)) return "Для текстовой таблицы выберите соответствующую кодировку и разделитель, затем проверьте заголовки.";
  return "Проверьте сообщение, выбранный формат и лист. Откройте копию в исходной программе и сохраните в поддерживаемом формате. Причина точнее указанного сообщения не установлена.";
}
