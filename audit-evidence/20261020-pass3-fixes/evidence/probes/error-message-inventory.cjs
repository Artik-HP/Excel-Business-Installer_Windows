// Проход 3: перечень сообщений об ошибках ядра через компилятор TypeScript (а не поиск по тексту): аргументы `new Error(...)`
// и `Error(...)` в src/core, src/shared и src/main.ts — строки, шаблоны `${…}`, сцепления. Выводит JSON со всеми текстами.
// Использование: node error-message-inventory.cjs <выход.json>
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "../../../..");
const out = process.argv[2];
const files = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(e.name)) files.push(p);
  }
};
walk(path.join(root, "src/core"));
walk(path.join(root, "src/shared"));
files.push(path.join(root, "src/main.ts"));

const items = [];
const kindOf = (node) =>
  ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? "static" : ts.isTemplateExpression(node) ? "template" : "expression";
for (const file of files) {
  const text = fs.readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const visit = (node) => {
    if ((ts.isNewExpression(node) || ts.isCallExpression(node)) && ts.isIdentifier(node.expression) && node.expression.text === "Error" && node.arguments?.length) {
      const arg = node.arguments[0];
      const kind = kindOf(arg);
      let message = null;
      if (kind === "static") message = arg.text;
      else if (kind === "template") {
        message = arg.head.text;
        arg.templateSpans.forEach((span, i) => (message += `{${i}}` + span.literal.text));
      }
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
      items.push({ file: path.relative(root, file).split(path.sep).join("/"), line: line + 1, kind, message, source: kind === "expression" ? arg.getText().slice(0, 120) : undefined });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}
const cyr = (s) => /[А-Яа-яЁёІіЇїЄєҐґ]/.test(s ?? "");
const summary = {
  total: items.length,
  static: items.filter((i) => i.kind === "static").length,
  template: items.filter((i) => i.kind === "template").length,
  expression: items.filter((i) => i.kind === "expression").length,
  cyrillic: items.filter((i) => cyr(i.message)).length,
  distinctCyrillic: new Set(items.filter((i) => cyr(i.message)).map((i) => i.message)).size,
};
fs.writeFileSync(out, JSON.stringify({ summary, items }, null, 1));
console.log(JSON.stringify(summary));
