// Тексты журнала запусков, подтверждений и уведомлений. Они записываются в базу на языке интерфейса
// на момент события (как строки журнала), поэтому словарь живёт рядом с движком, а не в окне.
import {workflowTradeText} from "../../shared/workflow-trade-text.js";
export type WfLang = "ru" | "uk" | "en";
const ru = {
  ...workflowTradeText.ru,
  export_done: "Файл сохранён: {file}",
  backup_done: "Резервная копия создана: {file}",
  drafts_done: "Создано черновиков заказов: {count} ({numbers})",
  drafts_none: "Новые заказы не нужны",
  drafts_skipped:
    "Пропущено поставщиков: {skipped} (уже есть черновик или утверждённый заказ)",
  analyzed:
    "Прайс «{file}» разобран: изменений — {changes}, на проверку — {review}, новых — {newItems}, ошибок — {errors}, подозрительных — {suspicious}",
  applied: "Прайс-лист применён: обновлено цен поставщика — {prices}",
  cond_true: "Условие выполнено: {metric} {op} {value} (сейчас {actual})",
  cond_false:
    "Условие не выполнено: {metric} = {actual}, нужно {op} {value}; сценарий остановлен",
  notified: "Уведомление создано",
  sent: "Отправлено во внешний сервис: {channel}",
  send_unavailable: "Отправка во внешние сервисы сейчас недоступна",
  retry: "Ошибка: {error}. Повтор {attempt} из {retries} через {seconds} с",
  awaiting: "Ожидает подтверждения",
  approved: "Подтверждено",
  rejected: "Отклонено пользователем",
  cancelled: "Отменено пользователем",
  interrupted: "Выполнение прервано закрытием программы",
  lostSession:
    "Ожидание подтверждения прервано перезапуском программы: запустите сценарий снова",
  expired: "Подтверждение не получено за {days} дн.",
  metric_lowStockCount: "низких остатков",
  metric_draftCount: "созданных черновиков",
  metric_changes: "изменений цен",
  metric_review: "строк на проверку",
  metric_newItems: "новых товаров",
  metric_errors: "ошибок",
  metric_suspicious: "подозрительных изменений",
  approval_priceListApply: "Применить прайс-лист поставщика",
  approval_supplier: "Поставщик: {supplier}",
  approval_file: "Файл: {file}",
  approval_changes: "Изменений цен: {changes}",
  approval_review: "На проверку (применены не будут): {review}",
  approval_new: "Новых позиций: {newItems}",
  approval_suspicious: "Подозрительных изменений: {suspicious}",
  n_failed_title: "Сценарий «{name}» не выполнен",
  n_approval_title: "Сценарий «{name}» ждёт подтверждения",
  n_approval_body: "Откройте «Автоматизация» → «Подтверждения».",
  n_folder_title: "Папка недоступна",
  n_folder_body: "Сценарий «{name}»: папка не найдена или недоступна.",
  n_files_title: "Слишком много новых файлов",
  n_files_body:
    "Сценарий «{name}»: взято {count} файлов, остальные будут обработаны позже.",
  draft_note: "Создано сценарием «{name}»",
  n_restore_title: "Сценарии выключены после восстановления",
  n_restore_body:
    "Восстановленные сценарии не запускаются сами: проверьте папки и включите нужные заново.",
  restore_cancelled: "Запуск отменён: база восстановлена из копии",
  untrusted: "Папка не подтверждена на этом компьютере: выберите её заново",
  stopped: "Сценарий остановлен: база данных была заменена",
};
export type WfKey = keyof typeof ru;
const uk: Record<WfKey, string> = {
  ...workflowTradeText.uk,
  export_done: "Файл збережено: {file}",
  backup_done: "Резервну копію створено: {file}",
  drafts_done: "Створено чернеток замовлень: {count} ({numbers})",
  drafts_none: "Нові замовлення не потрібні",
  drafts_skipped:
    "Пропущено постачальників: {skipped} (вже є чернетка або затверджене замовлення)",
  analyzed:
    "Прайс «{file}» розібрано: змін — {changes}, на перевірку — {review}, нових — {newItems}, помилок — {errors}, підозрілих — {suspicious}",
  applied: "Прайс-лист застосовано: оновлено цін постачальника — {prices}",
  cond_true: "Умову виконано: {metric} {op} {value} (зараз {actual})",
  cond_false:
    "Умову не виконано: {metric} = {actual}, потрібно {op} {value}; сценарій зупинено",
  notified: "Сповіщення створено",
  sent: "Надіслано у зовнішній сервіс: {channel}",
  send_unavailable: "Надсилання у зовнішні сервіси зараз недоступне",
  retry: "Помилка: {error}. Повтор {attempt} з {retries} через {seconds} с",
  awaiting: "Очікує підтвердження",
  approved: "Підтверджено",
  rejected: "Відхилено користувачем",
  cancelled: "Скасовано користувачем",
  interrupted: "Виконання перервано закриттям програми",
  lostSession:
    "Очікування підтвердження перервано перезапуском програми: запустіть сценарій знову",
  expired: "Підтвердження не отримано за {days} дн.",
  metric_lowStockCount: "низьких залишків",
  metric_draftCount: "створених чернеток",
  metric_changes: "змін цін",
  metric_review: "рядків на перевірку",
  metric_newItems: "нових товарів",
  metric_errors: "помилок",
  metric_suspicious: "підозрілих змін",
  approval_priceListApply: "Застосувати прайс-лист постачальника",
  approval_supplier: "Постачальник: {supplier}",
  approval_file: "Файл: {file}",
  approval_changes: "Змін цін: {changes}",
  approval_review: "На перевірку (застосовано не буде): {review}",
  approval_new: "Нових позицій: {newItems}",
  approval_suspicious: "Підозрілих змін: {suspicious}",
  n_failed_title: "Сценарій «{name}» не виконано",
  n_approval_title: "Сценарій «{name}» чекає підтвердження",
  n_approval_body: "Відкрийте «Автоматизація» → «Підтвердження».",
  n_folder_title: "Папка недоступна",
  n_folder_body: "Сценарій «{name}»: папку не знайдено або вона недоступна.",
  n_files_title: "Забагато нових файлів",
  n_files_body:
    "Сценарій «{name}»: взято {count} файлів, решту буде оброблено пізніше.",
  draft_note: "Створено сценарієм «{name}»",
  n_restore_title: "Сценарії вимкнено після відновлення",
  n_restore_body:
    "Відновлені сценарії не запускаються самі: перевірте папки та ввімкніть потрібні знову.",
  restore_cancelled: "Запуск скасовано: базу відновлено з копії",
  untrusted: "Папку не підтверджено на цьому комп'ютері: виберіть її знову",
  stopped: "Сценарій зупинено: базу даних було замінено",
};
const en: Record<WfKey, string> = {
  ...workflowTradeText.en,
  export_done: "File saved: {file}",
  backup_done: "Backup created: {file}",
  drafts_done: "Order drafts created: {count} ({numbers})",
  drafts_none: "No new orders needed",
  drafts_skipped:
    "Suppliers skipped: {skipped} (a draft or approved order already exists)",
  analyzed:
    "Price list “{file}” analysed: changes — {changes}, to review — {review}, new — {newItems}, errors — {errors}, suspicious — {suspicious}",
  applied: "Price list applied: supplier prices updated — {prices}",
  cond_true: "Condition met: {metric} {op} {value} (now {actual})",
  cond_false:
    "Condition not met: {metric} = {actual}, need {op} {value}; the workflow stopped",
  notified: "Notification created",
  sent: "Sent to an external service: {channel}",
  send_unavailable: "Sending to external services is unavailable right now",
  retry: "Error: {error}. Retry {attempt} of {retries} in {seconds} s",
  awaiting: "Waiting for approval",
  approved: "Approved",
  rejected: "Rejected by the user",
  cancelled: "Cancelled by the user",
  interrupted: "Run interrupted when the program was closed",
  lostSession:
    "Waiting for approval was interrupted by a restart: run the workflow again",
  expired: "No approval within {days} days",
  metric_lowStockCount: "low-stock items",
  metric_draftCount: "created drafts",
  metric_changes: "price changes",
  metric_review: "rows to review",
  metric_newItems: "new products",
  metric_errors: "errors",
  metric_suspicious: "suspicious changes",
  approval_priceListApply: "Apply the supplier price list",
  approval_supplier: "Supplier: {supplier}",
  approval_file: "File: {file}",
  approval_changes: "Price changes: {changes}",
  approval_review: "To review (will not be applied): {review}",
  approval_new: "New items: {newItems}",
  approval_suspicious: "Suspicious changes: {suspicious}",
  n_failed_title: "Workflow “{name}” failed",
  n_approval_title: "Workflow “{name}” is waiting for approval",
  n_approval_body: "Open “Automation” → “Approvals”.",
  n_folder_title: "Folder unavailable",
  n_folder_body:
    "Workflow “{name}”: the folder was not found or is unavailable.",
  n_files_title: "Too many new files",
  n_files_body:
    "Workflow “{name}”: took {count} files, the rest will be processed later.",
  draft_note: "Created by the workflow “{name}”",
  n_restore_title: "Workflows turned off after a restore",
  n_restore_body:
    "Restored workflows do not start on their own: check the folders and turn on the ones you need again.",
  restore_cancelled: "Run cancelled: the database was restored from a copy",
  untrusted: "The folder is not confirmed on this computer: choose it again",
  stopped: "The workflow was stopped: the database was replaced",
};
const dictionaries: Record<WfLang, Record<WfKey, string>> = { ru, uk, en };

/** Текст на языке интерфейса с подстановкой {параметров}. */
export function wfText(
  lang: WfLang,
  key: WfKey,
  params: Record<string, string | number> = {},
): string {
  return dictionaries[lang][key].replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : whole,
  );
}
