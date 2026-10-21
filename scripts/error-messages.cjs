// Перечень сообщений об ошибках, которые ядро и основной процесс показывают пользователю: аргументы `new Error(...)` /
// `Error(...)` в src/core, src/shared и src/main.ts. Разбирается компилятором TypeScript (а не поиском по тексту):
// строка → как есть; шаблон `…${x}…` → «…{0}…»; сцепление «"текст: " + x» → «текст: {0}». Остальные выражения
// (переменная, вызов функции) пропускаются — их тексты попадают в перечень там, где созданы.
// Используется тестом полноты каталога переводов (test/error-i18n.test.ts) и для пополнения каталога:
//   node scripts/error-messages.cjs            — список русских сообщений, которых нет в каталоге (JSON)
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const CYRILLIC = /[А-Яа-яЁёІіЇїЄєҐґ]/;

function sourceFiles() {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.tsx?$/.test(entry.name)) files.push(full);
    }
  };
  walk(path.join(root, "src/core"));
  walk(path.join(root, "src/shared"));
  files.push(path.join(root, "src/main.ts"));
  return files;
}

/** Текст сообщения с местами подстановки «{0}», «{1}»… или null, если выражение не сводится к шаблону. */
function messageOf(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    let text = node.head.text;
    node.templateSpans.forEach((span, i) => (text += `{${i}}` + span.literal.text));
    return text;
  }
  if (ts.isParenthesizedExpression(node)) return messageOf(node.expression);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    // сцепление: подряд идущие части; не-строковые части становятся местами подстановки
    const parts = [];
    const flatten = (n) => {
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        flatten(n.left);
        flatten(n.right);
      } else parts.push(n);
    };
    flatten(node);
    if (!parts.some((p) => ts.isStringLiteral(p) || ts.isNoSubstitutionTemplateLiteral(p) || ts.isTemplateExpression(p))) return null;
    let text = "";
    let index = 0;
    for (const p of parts) {
      const literal = ts.isStringLiteral(p) || ts.isNoSubstitutionTemplateLiteral(p) ? p.text : null;
      if (literal !== null) text += literal;
      else if (ts.isTemplateExpression(p)) {
        text += p.head.text;
        for (const span of p.templateSpans) text += `{${index++}}` + span.literal.text;
      } else text += `{${index++}}`;
    }
    return text;
  }
  return null;
}

/** Сообщения выражения: условное «a ? "x" : "y"» даёт оба варианта. */
function messagesOf(node) {
  if (ts.isParenthesizedExpression(node)) return messagesOf(node.expression);
  if (ts.isConditionalExpression(node)) return [...messagesOf(node.whenTrue), ...messagesOf(node.whenFalse)];
  const one = messageOf(node);
  return one === null ? [] : [one];
}

/** Конструкторы ошибок и номер аргумента с текстом сообщения. */
const CONSTRUCTORS = { Error: 0, ExprError: 0, ApiError: 1 };
/** Вызовы, текст которых тоже показывается пользователю: `fail("…")` — неудачный результат запроса к внешней модели. */
const RESULT_CALLS = { fail: 0 };
const propertyName = (p) =>
  (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))
    ? p.name.text
    : null;
/**
 * Выражения с текстом, который окно показывает пользователю, кроме конструкторов ошибок (проход 4):
 * результат проверки или отправки `{ ok, message: "…" }` (интеграции; окно переводит его при показе) и собственные тексты
 * проверок схем — `.refine(…, "…")`, `.refine(…, { message: "…" })` (приходят в окно внутри «Проверьте заполнение полей: …»).
 */
function textNodes(node) {
  if (ts.isObjectLiteralExpression(node)) {
    const names = node.properties.map(propertyName);
    if (names.includes("ok") && names.includes("message"))
      return node.properties.filter((p) => ts.isPropertyAssignment(p) && propertyName(p) === "message").map((p) => p.initializer);
  }
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === "refine" && node.arguments.length > 1) {
      const second = node.arguments[1];
      if (ts.isObjectLiteralExpression(second))
        return second.properties.filter((p) => ts.isPropertyAssignment(p) && propertyName(p) === "message").map((p) => p.initializer);
      return [second];
    }
    if (ts.isIdentifier(callee) && callee.text in RESULT_CALLS && node.arguments.length > RESULT_CALLS[callee.text])
      return [node.arguments[RESULT_CALLS[callee.text]]];
  }
  return [];
}

/** Все русские сообщения: [{ message, file, line }]. */
function collectErrorMessages() {
  const found = [];
  for (const file of sourceFiles()) {
    const text = fs.readFileSync(file, "utf8");
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node) => {
      if (
        (ts.isNewExpression(node) || ts.isCallExpression(node)) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text in CONSTRUCTORS &&
        node.arguments?.length > CONSTRUCTORS[node.expression.text]
      ) {
        for (const message of messagesOf(node.arguments[CONSTRUCTORS[node.expression.text]])) {
          if (!CYRILLIC.test(message)) continue;
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
          found.push({ message, file: path.relative(root, file).split(path.sep).join("/"), line: line + 1 });
        }
      }
      for (const expression of textNodes(node))
        for (const message of messagesOf(expression)) {
          if (!CYRILLIC.test(message)) continue;
          const { line } = sf.getLineAndCharacterOfPosition(expression.getStart());
          found.push({ message, file: path.relative(root, file).split(path.sep).join("/"), line: line + 1 });
        }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return found;
}

module.exports = { collectErrorMessages };

if (require.main === module) {
  // каталог читается как текст: файл TypeScript, но его записи — простые литералы ["ru", "uk", "en"]
  const catalogFile = path.join(root, "src/shared/error-catalog.ts");
  const known = new Set();
  if (fs.existsSync(catalogFile)) {
    const sf = ts.createSourceFile(catalogFile, fs.readFileSync(catalogFile, "utf8"), ts.ScriptTarget.Latest, true);
    const visit = (node) => {
      if (ts.isArrayLiteralExpression(node) && node.elements.length === 3 && node.elements.every((e) => ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)))
        known.add(node.elements[0].text);
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  const missing = new Map();
  for (const item of collectErrorMessages()) {
    if (known.has(item.message)) continue;
    const entry = missing.get(item.message) ?? { message: item.message, places: [] };
    entry.places.push(`${item.file}:${item.line}`);
    missing.set(item.message, entry);
  }
  console.log(JSON.stringify([...missing.values()], null, 1));
}
