import {
  labelLayouts,
  type DocBlock,
  type DocCell,
  type DocColumn,
  type DocModel,
  type DocTable,
  type DocTag,
} from "../../shared/documents.js";
import { barsSvg, code128, encodeRetail, qrSvg } from "./barcode.js";
import { label } from "./strings.js";
import { DOC_CSS, cssString } from "./style.js";

// Модель документа → разметка. Весь пользовательский текст экранируется; логотип допускается
// только как data URL картинки. Скриптов в документе нет.
const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESCAPES[c]);
const lines = (list: string[]) => list.map(esc).join("<br>");
export const cellText = (c: DocCell) => (typeof c === "string" ? c : c.text);
const LOGO = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/;

const alignClass = (col: DocColumn | undefined, cell: DocCell) =>
  col?.align === "right"
    ? "r"
    : col?.align === "center"
      ? "c"
      : col?.align === "left"
        ? "l"
        : typeof cell === "string"
          ? "l"
          : "r";

function tableHtml(table: DocTable): string {
  const head = table.columns
    .map(
      (c) =>
        `<th class="${c.align === "right" ? "r" : c.align === "center" ? "c" : "l"}">${esc(c.label)}</th>`,
    )
    .join("");
  const row = (cells: DocCell[], tag: "td" = "td") =>
    `<tr>${cells
      .map(
        (c, i) =>
          `<${tag} class="${alignClass(table.columns[i], c)}">${esc(cellText(c))}</${tag}>`,
      )
      .join("")}</tr>`;
  return `${table.title ? `<h3 class="sfd-block-title">${esc(table.title)}</h3>` : ""}<table><thead><tr>${head}</tr></thead><tbody>${table.rows.map((r) => row(r)).join("")}</tbody>${table.totals ? `<tfoot>${row(table.totals)}</tfoot>` : ""}</table>`;
}

/** Код ценника: картинка, а для линейных кодов ещё и подпись цифрами обычным текстом. */
function codeHtml(code: NonNullable<DocTag["code"]>): string {
  if (code.format === "qr") return qrSvg(code.value) ?? "";
  const bars =
    code.format === "ean13" ? encodeRetail(code.value) : code128(code.value);
  return bars
    ? `${barsSvg(bars)}<span class="sfd-code-text">${esc(bars.text)}</span>`
    : "";
}

function tagsHtml(block: Extract<DocBlock, { type: "tags" }>): string {
  const layout = labelLayouts[block.layout];
  const perPage = layout.cols * layout.rows;
  // Масштаб оформления: шрифты и штрихкод подстраиваются под размер этикетки (базовый — 70 × 37 мм).
  const u = Math.min(
    1.6,
    Math.max(0.6, Math.min(layout.w / 70, layout.h / 37)),
  );
  const pages: DocTag[][] = [];
  for (let i = 0; i < block.tags.length; i += perPage)
    pages.push(block.tags.slice(i, i + perPage));
  return pages
    .map((tags) => {
      const cells = tags
        .map((t) => {
          const sku = [t.sku, t.unit].filter(Boolean).join(" · ");
          return `<div class="sfd-tag"><div class="sfd-tag-name">${esc(t.name)}</div><div><div class="sfd-tag-price">${esc(t.price)}</div>${sku ? `<div class="sfd-tag-sku">${esc(sku)}</div>` : ""}</div>${t.code ? `<div class="sfd-tag-code">${codeHtml(t.code)}</div>` : ""}</div>`;
        })
        .join("");
      // Высота на долю миллиметра меньше страницы: иначе Chromium добавляет пустую страницу.
      return `<section class="sfd-sheet" style="--u:${u.toFixed(3)}mm;width:${layout.pageW}mm;height:calc(${layout.pageH}mm - .3mm);padding:${layout.my}mm 0 0 ${layout.mx}mm;grid-template-columns:repeat(${layout.cols},${layout.w}mm);grid-auto-rows:${layout.h}mm">${cells}</section>`;
    })
    .join("");
}

function blockHtml(block: DocBlock): string {
  switch (block.type) {
    case "table":
      return tableHtml(block.table);
    case "kpis":
      return `<div class="sfd-kpis">${block.items
        .map(
          (k) =>
            `<div class="sfd-kpi"><small>${esc(k.label)}</small><b>${esc(k.value)}</b>${k.delta ? `<span class="${k.trend ?? "flat"}">${esc(k.delta)}</span>` : ""}</div>`,
        )
        .join("")}</div>`;
    case "text":
      return `${block.title ? `<h3 class="sfd-block-title">${esc(block.title)}</h3>` : ""}<p class="sfd-notes">${esc(block.text)}</p>`;
    case "tags":
      return tagsHtml(block);
  }
}

/** Тело документа (без html/head): им же заполняется превью в окне программы. */
export function renderBody(
  model: DocModel,
  options: { logo?: string } = {},
): string {
  const logo = options.logo && LOGO.test(options.logo) ? options.logo : "";
  const labelsOnly =
    model.blocks.length > 0 && model.blocks.every((b) => b.type === "tags");
  const parts: string[] = [];
  if (model.draft)
    parts.push(
      `<div class="sfd-watermark">${esc(label(model.lang, "draft"))}</div>`,
    );
  if (!labelsOnly) {
    const company =
      model.company.name || model.company.lines.length
        ? `<div class="sfd-company">${logo ? `<img class="sfd-logo" alt="" src="${logo}">` : ""}<div>${model.company.name ? `<strong>${esc(model.company.name)}</strong><br>` : ""}<span class="sfd-muted">${lines(model.company.lines)}</span></div></div>`
        : `<div class="sfd-company">${logo ? `<img class="sfd-logo" alt="" src="${logo}">` : ""}</div>`;
    const head = [model.number ? `№ ${esc(model.number)}` : "", esc(model.date)]
      .filter(Boolean)
      .join(" · ");
    parts.push(
      `<header class="sfd-head">${company}<div class="sfd-title"><h1>${esc(model.title)}</h1><div class="sfd-no">${head}</div></div></header>`,
    );
    if (model.parties.length)
      parts.push(
        `<section class="sfd-parties">${model.parties
          .map(
            (p) =>
              `<div class="sfd-party"><h2>${esc(p.label)}</h2><p>${lines(p.lines)}</p></div>`,
          )
          .join("")}</section>`,
      );
    if (model.meta.length)
      parts.push(
        `<dl class="sfd-meta">${model.meta
          .map(
            (m) =>
              `<div><dt>${esc(m.label)}:</dt><dd>${esc(m.value)}</dd></div>`,
          )
          .join("")}</dl>`,
      );
  }
  for (const block of model.blocks) parts.push(blockHtml(block));
  if (model.summary.length)
    parts.push(
      `<table class="sfd-summary"><tbody>${model.summary
        .map((s) => {
          const value = esc(cellText(s.value));
          return `<tr><td>${s.strong ? `<strong>${esc(s.label)}</strong>` : esc(s.label)}</td><td class="r">${s.strong ? `<strong>${value}</strong>` : value}</td></tr>`;
        })
        .join("")}</tbody></table>`,
    );
  if (model.notes)
    parts.push(
      `<p class="sfd-notes"><strong>${esc(label(model.lang, "note"))}:</strong> ${esc(model.notes)}</p>`,
    );
  if (model.signatures.length)
    parts.push(
      `<div class="sfd-sign">${model.signatures.map((s) => `<div>${esc(s)}</div>`).join("")}</div>`,
    );
  if (!labelsOnly && (model.footer || model.disclaimer))
    parts.push(
      `<footer class="sfd-foot">${model.footer ? `<p>${esc(model.footer)}</p>` : ""}${model.disclaimer ? `<p>${esc(model.disclaimer)}</p>` : ""}</footer>`,
    );
  return `<div class="sfd">${parts.join("")}</div>`;
}

/** Размер страницы, поля и колонтитул «номер — страница N / M» для печати. */
export function pageCss(model: DocModel): string {
  const { width, height, margin } = model.page;
  if (model.kind === "priceTags")
    return `@page{size:${width}mm ${height}mm;margin:0}`;
  const box = `font:8pt "Segoe UI",Arial,sans-serif;color:#666`;
  const left = [model.number, model.title].filter(Boolean).join(" · ");
  return `@page{size:${width}mm ${height}mm;margin:${margin}mm ${margin}mm ${margin + 6}mm;@bottom-left{content:${cssString(left)};${box}}@bottom-right{content:${cssString(label(model.lang, "page"))} " " counter(page) " / " counter(pages);${box}}}`;
}

export type PageParts = {
  title: string;
  lang: string;
  css: string;
  pageCss: string;
  body: string;
};

/** Самостоятельная страница для печати в PDF из готовых частей документа. */
export function composePage(parts: PageParts): string {
  return `<!doctype html><html lang="${esc(parts.lang)}"><head><meta charset="utf-8"><title>${esc(parts.title)}</title><style>html,body{margin:0;background:#fff}${parts.css}${parts.pageCss}</style></head><body>${parts.body}</body></html>`;
}

/** Части документа: тело, стили, правила печати и заголовок. */
export function renderParts(
  model: DocModel,
  options: { logo?: string } = {},
): PageParts {
  return {
    title: [model.number, model.title].filter(Boolean).join(" "),
    lang: model.lang,
    css: DOC_CSS,
    pageCss: pageCss(model),
    body: renderBody(model, options),
  };
}

export const renderPage = (model: DocModel, options: { logo?: string } = {}) =>
  composePage(renderParts(model, options));
