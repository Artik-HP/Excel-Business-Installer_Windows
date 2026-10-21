import yauzl from "yauzl";

// Проверка безопасности архива книги XLSX/XLSM перед чтением (защита от zip-бомб). Само чтение — потоковое
// (`xlsx-stream.ts`) и для старых форматов `legacy.ts`; прежний путь через загрузчик ExcelJS (`readXlsxSheets`,
// `assertWorkbookBytes`) нигде не вызывался и удалён в проходе 3 аудита (20.10.2026, замечание O10).

/** Проверка архива: размер распаковки и число записей (защита от zip-бомб). */
export async function inspectZip(data: Buffer): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    yauzl.fromBuffer(data, { lazyEntries: true }, (error, zip) => {
      if (error || !zip) {
        reject(new Error("Повреждённый XLSX"));
        return;
      }
      let expanded = 0;
      let count = 0;
      zip.on("error", reject);
      zip.on("entry", (entry: yauzl.Entry) => {
        expanded += entry.uncompressedSize;
        count++;
        if (expanded > 200 * 1024 * 1024 || count > 10000) {
          zip.close();
          reject(new Error("Превышен безопасный размер распакованной книги"));
        } else zip.readEntry();
      });
      zip.on("end", resolve);
      zip.readEntry();
    });
  });
}
