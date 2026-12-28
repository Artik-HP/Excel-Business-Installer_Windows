import { describe, expect, it } from "vitest";
import { errorHelp } from "../src/renderer/error-help";

describe("error advice keeps distinct causes", () => {
  it.each([
    ["Недостаточно прав для этого действия", "security"],
    ["Недостаточно места на диске для резервной копии", "undo"],
    ["Ошибка чтения или записи на диск. Проверьте диск и повторите — изменения не сохранены", "undo"],
    ["Недостаточно доступного товара", "shortage"],
    ["Недостаточно подходящих партий: проверьте срок годности", "shortage"],
    ["Файл занят Excel", "undo"],
    ["Неверная карта колонок", "column"],
    ["Повреждённая книга XLSX", "empty"],
    ["Network timeout", "integration"],
    ["Истёк срок лицензии", "security"],
    ["Операция отменена", "preview"],
    ["Предпросмотр устарел", "preview"],
    ["Неизвестный контрольный отказ 553", "preview"],
  ])("%s", (message, topic) => expect(errorHelp(message).topic).toBe(topic));
});
