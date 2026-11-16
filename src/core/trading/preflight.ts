import yauzl from "yauzl";
import { SaxesParser } from "saxes";
import { utils } from "xlsx";

/** Bound dimensions/merge metadata before the workbook reader allocates cells. */
export async function preflightWorkbook(data: Buffer): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    yauzl.fromBuffer(data, { lazyEntries: true }, (error, zip) => {
      if (error || !zip) {
        reject(error ?? new Error("Повреждённая книга"));
        return;
      }
      let failed = false,
        totalArea = 0,
        sheets = 0;
      const fail = (e: unknown) => {
        if (!failed) {
          failed = true;
          zip.close();
          reject(e);
        }
      };
      zip.on("error", fail);
      zip.on("end", () => {
        if (!failed) resolve();
      });
      zip.on("entry", (entry: yauzl.Entry) => {
        if (!/^xl\/worksheets\/[^/]+\.xml$/.test(entry.fileName)) {
          zip.readEntry();
          return;
        }
        if (++sheets > 100) {
          fail(new Error("Лимит: 100 листов"));
          return;
        }
        zip.openReadStream(entry, (e, stream) => {
          if (e || !stream) {
            fail(e ?? new Error("Не читается лист"));
            return;
          }
          let maxRow = 0,
            maxCol = 0;
          const parser = new SaxesParser({ xmlns: false });
          const check = (ref: string) => {
            const r = utils.decode_range(ref);
            if (
              ![r.s.r, r.s.c, r.e.r, r.e.c].every(
                (v) => Number.isSafeInteger(v) && v >= 0,
              ) ||
              r.e.r < r.s.r ||
              r.e.c < r.s.c ||
              r.e.r >= 100_000 ||
              r.e.c >= 16_384
            )
              throw new Error(
                "Лист или объединение превышает допустимые координаты",
              );
            maxRow = Math.max(maxRow, r.e.r + 1);
            maxCol = Math.max(maxCol, r.e.c + 1);
            if (maxRow * maxCol + totalArea > 2_000_000)
              throw new Error("Лимит сеанса: 2 000 000 ячеек");
          };
          parser.on("doctype", () => {
            throw new Error("DTD в книге не допускается");
          });
          parser.on("opentag", (tag) => {
            const name = tag.name.split(":").at(-1);
            if (
              ["dimension", "mergeCell"].includes(name ?? "") &&
              tag.attributes.ref
            )
              check(String(tag.attributes.ref));
            if (name === "c" && tag.attributes.r)
              check(String(tag.attributes.r));
          });
          parser.on("error", fail);
          stream.setEncoding("utf8");
          stream.on("data", (chunk) => {
            try {
              if (!failed) parser.write(String(chunk));
            } catch (err) {
              stream.destroy();
              fail(err);
            }
          });
          stream.on("error", fail);
          stream.on("end", () => {
            try {
              if (!failed) {
                parser.close();
                totalArea += maxRow * maxCol;
                zip.readEntry();
              }
            } catch (err) {
              fail(err);
            }
          });
        });
      });
      zip.readEntry();
    });
  });
}
