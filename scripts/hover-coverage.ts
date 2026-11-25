import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { hoverSites, controlHelp } from "../src/renderer/hover-content";
import sourceDetails from "../src/renderer/hover-bindings.json";
import { helpTopics } from "../src/renderer/guidance-data";

const details: Record<string, { label: string }> = sourceDetails;

export function hoverCoverage() {
  const rows = Object.entries(hoverSites).map(([id, b]) => ({ id, file: b.file, tag: b.tag, label: details[id].label, disabled: Boolean(b.disabled), article: controlHelp(id)!.topic, text: controlHelp(id)!.text, specificText: controlHelp(id)!.authored }));
  const unbound: string[] = [], missing: string[] = [];
  const controls = new Set(["button", "HelpButton", "input", "select", "HelpSelect", "textarea", "summary", "a", "GuidedInput", "GuidedTextarea"]);
  for (const file of fs.readdirSync("src/renderer").filter(f => f.endsWith(".tsx"))) {
    const ast = ts.createSourceFile(file, fs.readFileSync(path.join("src/renderer", file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const walk = (node: ts.Node) => {
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && controls.has(node.tagName.getText(ast))) {
        const attrs = node.attributes.properties.filter(ts.isJsxAttribute);
        const attr = (name: string) => attrs.find(a => a.name.getText(ast) === name)?.initializer;
        const id = attr("data-help-id");
        // The popup action explains itself; the HelpButton forwards the caller's id.
        const infrastructure = file === "HoverHelp.tsx";
        if (!id && !attr("data-help-topic") && !attr("data-help-skip") && !infrastructure) unbound.push(`${file}:${ast.getLineAndCharacterOfPosition(node.pos).line + 1}`);
        if (id && ts.isStringLiteral(id) && !(id.text in hoverSites)) missing.push(id.text);
      }
      ts.forEachChild(node, walk);
    }; walk(ast);
  }
  return {
    sourceSites: rows.length, files: new Set(rows.map(r => r.file)).size,
    buttons: rows.filter(r => r.tag === "button").length,
    disabledSites: rows.filter(r => r.disabled).length,
    specificTexts: rows.filter(r => r.specificText).length,
    contextualTexts: rows.filter(r => !r.specificText).length,
    unbound, missing, validArticles: rows.every(r => r.article in helpTopics),
    exceptions: [
      "Кнопки внутри единственной всплывающей панели и оболочка HelpButton используют инфраструктуру самой справки.",
      "App.001: кнопка повтора на переходном экране первоначальной загрузки до готовности HelpProvider сопровождается текстом ошибки; всплывающая система монтируется после готовности интерфейса.",
      "Нативные option используют мини-справку своего select; строки виртуальной таблицы не получают отдельных компонентов справки.",
      "Обычные ячейки данных и декоративные графические элементы не являются командами. Четыре KPI и предусмотренные статусы имеют отдельные смысловые привязки.",
      "283 источниковых места используют контекстную статью инструмента или поля вместо отдельного нового текста; динамические поля дополнительно уточняются устойчивым ключом data-help-key.",
    ], rows,
  };
}
if (process.argv[1]?.endsWith("hover-coverage.ts")) {
  const report = hoverCoverage();
  const out = "audit-evidence/20261101-hover-trial";
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "HOVER_COVERAGE.json"), JSON.stringify(report, null, 2) + "\n");
  fs.writeFileSync(path.join(out, "HOVER_COVERAGE.md"), `# Реестр мини-справок StoreFlow 5.3.0\n\nМеста в исходниках: ${report.sourceSites}; файлов: ${report.files}; кнопок: ${report.buttons}; мест с disabled: ${report.disabledSites}. Отдельный текст: ${report.specificTexts}; контекстная статья: ${report.contextualTexts}. Это число исходниковых привязок, не обещание числа уникальных видимых элементов. Динамические строки переиспользуют устойчивую привязку и смысловой ключ.\n\n${report.exceptions.map(x => "- " + x).join("\n")}\n\nБез привязки: ${report.unbound.length}; неизвестных ID: ${report.missing.length}; все статьи существуют: ${report.validArticles}.\n\n| ID | Исходник | Тип | Статья | Текст |\n|---|---|---|---|---|\n${report.rows.map(r => `| ${r.id} | ${r.file} | ${r.tag} | ${r.article} | ${r.text.replace(/\|/g, "/").replace(/\n/g, " ")} |`).join("\n")}\n`);
  console.log(JSON.stringify({ ...report, rows: undefined }, null, 2));
}
