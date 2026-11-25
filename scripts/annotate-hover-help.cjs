// Maintainer tool: adds identifiers once; existing identifiers remain stable on reruns.
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.resolve(__dirname, '../src/renderer');
const registryFile = path.join(root, 'hover-bindings.json');
const sitesFile = path.join(root, 'hover-sites.json');
const previous = fs.existsSync(sitesFile) ? JSON.parse(fs.readFileSync(sitesFile, 'utf8')) : {};
const bindings = {};
const tagNames = new Set(['button', 'input', 'textarea', 'select', 'HelpSelect', 'summary', 'a', 'GuidedInput', 'GuidedTextarea', 'HelpButton']);
const whyDisabled = term => {
  if (/busy|operating|saving|loading|calculating|pending|working|sending|reviewing|running/i.test(term)) return 'Дождитесь завершения текущей операции.';
  if (/can\(|permission|allowed|role/i.test(term)) return 'Для этого действия сейчас нет необходимого права или доступа.';
  if (/page|offset|limit|step|index/i.test(term)) return 'Достигнута граница текущего списка или шага.';
  if (/plan|validat|preview|choice|variant/i.test(term)) return 'Сначала получите актуальный предпросмотр без ошибок и выберите результат.';
  if (/code|name|query|prompt|text|pin|value|expression/i.test(term)) return 'Заполните обязательные значения этой формы и проверьте их допустимость.';
  if (/selected|ids|lines|pick|source|target|store|supplier|file|table|view|session|recovery|length/i.test(term)) return 'Сначала выберите необходимые данные, позиции, файл или точки для этой операции.';
  return 'Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля.';
};
for (const file of fs.readdirSync(root).filter(f => f.endsWith('.tsx') && !['HoverHelp.tsx'].includes(f))) {
  let source = fs.readFileSync(path.join(root, file), 'utf8');
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const changes = [];
  let next = Math.max(0, ...Object.keys(previous).filter(k => k.startsWith(file.slice(0,-4) + '.')).map(k => Number(k.split('.').at(-1)))) + 1;
  let wrappers = false;
  let selectWrappers = false;
  function walk(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(ast);
      if (tagNames.has(tag)) {
        const attrs = node.attributes.properties.filter(ts.isJsxAttribute);
        const attr = name => attrs.find(a => a.name.getText(ast) === name)?.initializer;
        // The special ? triggers already have a contextual topic and are managed by the same popup.
        if (!attr('data-help-topic') && !attr('data-help-skip')) {
          const id = attr('data-help-id')?.text || `${file.slice(0,-4)}.${String(next++).padStart(3,'0')}`;
          if (!attr('data-help-id')) changes.push({ start: node.tagName.end, end: node.tagName.end, text: ` data-help-id="${id}"` });
          const parent = node.parent;
          const body = ts.isJsxElement(parent) ? parent.children.map(c => c.getText(ast)).join(' ').replace(/\s+/g,' ').trim() : '';
          let owner = node.parent;
          while (owner && !ts.isFunctionDeclaration(owner) && !ts.isVariableDeclaration(owner)) owner = owner.parent;
          const handler = (attr('onClick') || attr('onChange') || attr('onSubmit'))?.getText(ast).slice(0, 2400) || '';
          const label = attr('aria-label')?.getText(ast) || attr('name')?.getText(ast) || body.slice(0, 400);
          let field = node.parent;
          while (field && !(ts.isJsxElement(field) && field.openingElement.tagName.getText(ast) === 'Field') && field !== owner) field = field.parent;
          const fieldAttrs = field && ts.isJsxElement(field) ? field.openingElement.attributes.properties.filter(ts.isJsxAttribute) : [];
          const fieldLabel = fieldAttrs.find(a => a.name.getText(ast) === 'label')?.initializer?.getText(ast);
          const topic = fieldAttrs.find(a => a.name.getText(ast) === 'help')?.initializer?.text;
          const dynamic = (fieldLabel || label).match(/\bt\((\w+(?:\.\w+)*)\)/)?.[1];
          if (dynamic && !attr('data-help-key')) changes.push({ start: node.tagName.end, end: node.tagName.end, text: ` data-help-key={${dynamic}}` });
          const disabled = attr('disabled');
          if (['button', 'HelpButton', 'select', 'HelpSelect', 'GuidedInput', 'GuidedTextarea', 'input', 'textarea'].includes(tag) && disabled && ts.isJsxExpression(disabled) && disabled.expression) {
            const terms = [];
            const split = expr => { if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.BarBarToken) { split(expr.left); split(expr.right); } else terms.push(expr.getText(ast)); };
            split(disabled.expression);
            const reason = `{${terms.map(t => `(${t}) ? ${JSON.stringify(whyDisabled(t))} : `).join('')}""}`;
            const existing = attr('data-help-disabled-reason');
            if (existing) changes.push({ start: existing.getStart(ast), end: existing.end, text: reason });
            else changes.push({ start: node.tagName.end, end: node.tagName.end, text: ` data-help-disabled-reason=${reason}` });
          }
          bindings[id] = { file, owner: owner?.name?.getText(ast) || '', tag: tag === 'HelpButton' ? 'button' : tag === 'HelpSelect' ? 'select' : tag, label: fieldLabel || label, handler, disabled: attr('disabled')?.getText(ast) || '', ...(topic ? { topic } : {}), ...(previous[id]?.text ? { text: previous[id].text } : {}) };
          if ((tag === 'button') && attr('disabled')) {
            wrappers = true;
            changes.push({ start: node.tagName.getStart(ast), end: node.tagName.end, text: 'HelpButton' });
            if (ts.isJsxElement(parent)) changes.push({ start: parent.closingElement.tagName.getStart(ast), end: parent.closingElement.tagName.end, text: 'HelpButton' });
          }
          if (tag === 'select' && attr('disabled')) {
            selectWrappers = true; changes.push({ start: node.tagName.getStart(ast), end: node.tagName.end, text: 'HelpSelect' });
            if (ts.isJsxElement(parent)) changes.push({ start: parent.closingElement.tagName.getStart(ast), end: parent.closingElement.tagName.end, text: 'HelpSelect' });
          }
        }
      }
    }
    ts.forEachChild(node, walk);
  }
  walk(ast);
  for (const c of changes.sort((a,b) => b.start-a.start)) source = source.slice(0,c.start) + c.text + source.slice(c.end);
  if (wrappers && !source.includes('import { HelpButton }')) source = 'import { HelpButton } from "./HoverHelp";\n' + source;
  if (selectWrappers) source = 'import { HelpSelect } from "./HoverHelp";\n' + source;
  fs.writeFileSync(path.join(root, file), source);
}
const sourceDetails = Object.fromEntries(Object.entries(bindings).map(([id, { owner, label, handler }]) => [id, { owner, label, handler }]));
fs.writeFileSync(registryFile, JSON.stringify(sourceDetails, null, 2) + '\n');
const sites = Object.fromEntries(Object.entries(bindings).map(([id, b]) => [id, { file: b.file, tag: b.tag, key: b.label.match(/t\(["'`]([\w]+)["'`]\)/)?.[1], disabled: b.disabled, ...(b.topic ? { topic: b.topic } : {}), ...(b.text ? { text: b.text } : {}) }]));
fs.writeFileSync(sitesFile, JSON.stringify(sites, null, 2) + '\n');
console.log(JSON.stringify({ sites: Object.keys(bindings).length, files: new Set(Object.values(bindings).map(b => b.file)).size }));
