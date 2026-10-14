import fs from "node:fs";

/** Текст и размеры страниц PDF-файла (читает pdf.js: независимый от программы эталон). */
export async function readPdf(
  file: string,
): Promise<{ pages: string[]; sizes: { width: number; height: number }[] }> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({
    data: new Uint8Array(fs.readFileSync(file)),
    verbosity: 0,
  });
  const doc = await task.promise;
  const pages: string[] = [];
  const sizes: { width: number; height: number }[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const [x0, y0, x1, y1] = page.view;
    sizes.push({ width: x1 - x0, height: y1 - y0 });
    const content = await page.getTextContent();
    pages.push(
      content.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim(),
    );
  }
  await task.destroy();
  return { pages, sizes };
}
/** Миллиметры → пункты PDF (1 pt = 1/72 дюйма). */
export const mm = (value: number) => (value / 25.4) * 72;
