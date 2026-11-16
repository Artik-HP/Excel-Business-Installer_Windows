// Без зависимостей: попадает и в окно (preload), и в тесты.

/**
 * Electron оборачивает ошибку обработчика в техническую приставку: «Error invoking remote method 'storeflow:call': Error: текст».
 * Пользователю нужен только сам текст — в баннере, окнах и подписях он показывался вместе с приставкой.
 * Убирается ровно приставка Electron и один следующий за ней «Error: » (так сообщения main и приходят); имя другого
 * вида ошибки («TypeError: …») не трогается: это уже не наш понятный текст, и скрывать его нельзя.
 */
export function stripIpcErrorPrefix(message: string): string {
  return message.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, "");
}
