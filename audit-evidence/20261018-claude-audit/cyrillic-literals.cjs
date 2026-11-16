// Находит в компонентах окна русский текст, не вынесенный в словари (на другом языке интерфейса он останется русским).
const fs = require("fs");
const path = require("path");
const root = path.resolve("src/renderer");
const files = fs.readdirSync(root).filter((f) => /\.(tsx|ts)$/.test(f) && !/^i18n/.test(f));
const out = [];
for (const f of files) {
  let text = fs.readFileSync(path.join(root, f), "utf8");
  // убираем комментарии, сохраняя номера строк
  text = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  text = text.replace(/(^|[^:"'`])\/\/.*$/gm, (m, p) => p);
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    const re = /(["'`])((?:\\.|(?!\1).)*[А-Яа-яЁёІіЇїЄє](?:\\.|(?!\1).)*)\1/g;
    let m;
    while ((m = re.exec(line))) out.push(`${f}:${i + 1}: ${m[0].slice(0, 110)}`);
    // текст между тегами JSX
    const jsx = />\s*([^<>{}]*[А-Яа-яЁёІіЇїЄє][^<>{}]*)\s*</.exec(line);
    if (jsx) out.push(`${f}:${i + 1}: JSX ${jsx[1].trim().slice(0, 110)}`);
  });
}
console.log(out.join("\n") || "нет");
console.log("\nнайдено:", out.length);
