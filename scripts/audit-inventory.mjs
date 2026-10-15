import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
const out = path.resolve(
  process.argv[2] || "audit-evidence/20261015-technical",
);
fs.mkdirSync(out, { recursive: true });
const norm = (f) => f.replaceAll("\\", "/");
const files = (root) =>
  fs
    .readdirSync(root, { recursive: true })
    .map((f) => norm(path.join(root, f)))
    .filter((f) => fs.statSync(f).isFile());
const sources = files("src").filter((f) => /\.tsx?$/.test(f));
const tests = files("test").filter((f) => /\.(test|spec)\.tsx?$/.test(f));
const all = [...sources, ...tests];
const trees = new Map(
  all.map((f) => [
    f,
    ts.createSourceFile(
      f,
      fs.readFileSync(f, "utf8"),
      ts.ScriptTarget.Latest,
      true,
      f.endsWith("tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    ),
  ]),
);
const text = (n, sf) => n?.getText(sf).replace(/\s+/g, " ").trim() || "";
const line = (n, sf) =>
  sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
const props = (n) =>
  ts.isPropertyAssignment(n) ||
  ts.isMethodDeclaration(n) ||
  ts.isShorthandPropertyAssignment(n);
const variables = new Map();
for (const [file, sf] of trees) {
  const visit = (n) => {
    if (
      ts.isVariableDeclaration(n) &&
      n.initializer &&
      ts.isObjectLiteralExpression(n.initializer)
    ) {
      const name = text(n.name, sf);
      const bucket = variables.get(name) || [];
      bucket.push({ file, sf, object: n.initializer });
      variables.set(name, bucket);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}
const contracts = [];
for (const [name, entries] of variables) {
  if (!/Actions$/.test(name)) continue;
  for (const { file, sf, object } of entries) {
    if (!file.startsWith("src/shared/")) continue;
    for (const p of object.properties.filter(props))
      contracts.push({
        action: text(p.name, sf).replaceAll('"', ""),
        contract: `${file}:${line(p, sf)}`,
        schema: text(p.initializer, sf),
      });
  }
}
const actionNames = new Set(contracts.map((r) => r.action));
const actionRows = contracts.map((r) => ({
  ...r,
  handlers: [],
  rendererReferences: [],
  testReferences: [],
}));
const lookup = new Map(actionRows.map((r) => [r.action, r]));
for (const [file, sf] of trees) {
  const visit = (n) => {
    const key =
      props(n) && n.name ? text(n.name, sf).replaceAll('"', "") : undefined;
    if (key && actionNames.has(key) && file.startsWith("src/core/modules/"))
      lookup.get(key).handlers.push(`${file}:${line(n, sf)}`);
    if (
      ts.isCaseClause(n) &&
      ts.isStringLiteral(n.expression) &&
      lookup.has(n.expression.text) &&
      !file.startsWith("test/")
    )
      lookup.get(n.expression.text).handlers.push(`${file}:${line(n, sf)}`);
    if (ts.isStringLiteral(n) && lookup.has(n.text)) {
      const loc = `${file}:${line(n, sf)}`;
      if (file.startsWith("src/renderer/"))
        lookup.get(n.text).rendererReferences.push(loc);
      if (file.startsWith("test/")) lookup.get(n.text).testReferences.push(loc);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}
const controls = [];
for (const file of sources.filter((f) => f.endsWith(".tsx"))) {
  const sf = trees.get(file);
  const visit = (n) => {
    if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) {
      const opening = ts.isJsxElement(n) ? n.openingElement : n;
      const tag = text(opening.tagName, sf);
      if (
        [
          "button",
          "input",
          "select",
          "textarea",
          "form",
          "a",
          "summary",
        ].includes(tag)
      ) {
        const attrs = opening.attributes.properties.filter(ts.isJsxAttribute);
        const events = attrs
          .filter((a) => /^on[A-Z]/.test(text(a.name, sf)))
          .map((a) => ({
            event: text(a.name, sf),
            handler: text(a.initializer, sf),
          }));
        let form = n.parent;
        while (
          form &&
          !(
            ts.isJsxElement(form) &&
            text(form.openingElement.tagName, sf) === "form"
          )
        )
          form = form.parent;
        const formHandler = form
          ? `${file}:${line(form, sf)} ${text(form.openingElement.attributes, sf)}`
          : "";
        const body = text(n, sf);
        const refs = [
          ...new Set(
            [...body.matchAll(/["']([a-zA-Z][a-zA-Z0-9]+)["']/g)]
              .map((m) => m[1])
              .filter((s) => actionNames.has(s)),
          ),
        ];
        controls.push({
          file,
          line: line(n, sf),
          tag,
          attributes: attrs
            .filter((a) => !/^on[A-Z]/.test(text(a.name, sf)))
            .map((a) => text(a, sf)),
          label: ts.isJsxElement(n)
            ? n.children
                .map((c) => text(c, sf))
                .join(" ")
                .slice(0, 600)
            : "",
          events,
          formHandler,
          actionsInHandler: refs,
          text: body.slice(0, 3000),
          verification:
            "Static inventory; runtime coverage must be assessed separately",
        });
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}
const metrics = {
  sourceFiles: sources.length,
  testFiles: tests.length,
  ipcActions: actionRows.length,
  controls: controls.length,
  buttons: controls.filter((c) => c.tag === "button").length,
  buttonsWithoutExplicitClick: controls
    .filter(
      (c) => c.tag === "button" && !c.events.some((e) => e.event === "onClick"),
    )
    .map((c) => `${c.file}:${c.line}`),
  buttonsWithoutClickOrForm: controls
    .filter(
      (c) =>
        c.tag === "button" &&
        !c.events.some((e) => e.event === "onClick") &&
        !c.formHandler,
    )
    .map((c) => `${c.file}:${c.line}`),
};
const data = {
  generatedAt: new Date().toISOString(),
  metrics,
  sources,
  tests,
  actions: actionRows,
  controls,
};
fs.writeFileSync(
  path.join(out, "inventory.json"),
  JSON.stringify(data, null, 2),
);
const cell = (s) => String(s).replaceAll("|", "\\|").replaceAll("\n", " ");
fs.writeFileSync(
  path.join(out, "UI_MAP.md"),
  `# Static UI control map\n\nThis inventories JSX sites; one site may generate many runtime controls. Presence is not proof of successful execution. Submit buttons and summary elements may use native behavior.\n\n| Source | Control | Label / attributes | Handler | Direct IPC literals |\n|---|---|---|---|---|\n` +
    controls
      .map(
        (r) =>
          `| ${r.file}:${r.line} | ${r.tag} | ${cell(r.label || r.attributes.join(" "))} | ${cell(r.events.map((e) => e.event + ": " + e.handler).join("; "))} | ${r.actionsInHandler.join(", ")} |`,
      )
      .join("\n"),
);
fs.writeFileSync(
  path.join(out, "IPC_MAP.md"),
  `# IPC contracts and references\n\nReferences are static evidence, not coverage claims. Main-only dispatch and helper indirection require source review.\n\n| Action | Schema | Handler anchors | Renderer refs | Test refs |\n|---|---|---|---|---|\n` +
    actionRows
      .map(
        (r) =>
          `| ${r.action} | ${r.contract} | ${[...new Set(r.handlers)].join(", ")} | ${[...new Set(r.rendererReferences)].join(", ")} | ${[...new Set(r.testReferences)].slice(0, 20).join(", ")} |`,
      )
      .join("\n"),
);
console.log(JSON.stringify(metrics, null, 2));
