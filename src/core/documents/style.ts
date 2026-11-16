// Оформление печатных документов. Правила ограничены классом .sfd, поэтому тот же текст
// безопасно вставляется и в окно программы (превью), и в отдельную страницу для PDF.
export const DOC_CSS = `
:where(.sfd) :is(header,footer,section,h1,h2,h3,p,dl,dt,dd,table,thead,tbody,tfoot,tr,th,td,div,span,small,strong,b,img,svg,ul,li){all:revert}
.sfd{position:relative;font-family:"Segoe UI",Arial,"Noto Sans",sans-serif;font-size:10pt;line-height:1.35;color:#111;background:#fff}
.sfd *{box-sizing:border-box}
.sfd-head{display:flex;justify-content:space-between;align-items:flex-start;gap:8mm;padding-bottom:4mm;margin-bottom:5mm;border-bottom:.5mm solid #205e58}
.sfd-company{display:flex;gap:4mm;align-items:flex-start;min-width:0}
.sfd-company>div,.sfd-party{min-width:0;overflow-wrap:anywhere}
.sfd-logo{max-width:32mm;max-height:18mm;object-fit:contain}
.sfd-company strong{font-size:12pt}
.sfd-muted{color:#555;font-size:8.5pt}
.sfd-title{text-align:right;flex:none;max-width:60%}
.sfd-title h1{margin:0;font-size:17pt;line-height:1.15;font-weight:650;color:#205e58}
.sfd-no{margin-top:1mm;font-size:10pt;font-weight:600}
.sfd-parties{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4mm;margin-bottom:4mm}
.sfd-party{border:.2mm solid #cfd8d6;border-radius:1.5mm;padding:2.5mm 3mm}
.sfd-party h2{margin:0 0 1mm;font-size:8pt;letter-spacing:.04em;text-transform:uppercase;color:#205e58}
.sfd-party p{margin:0}
.sfd-meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(48mm,1fr));gap:1.5mm 6mm;margin:0 0 4mm}
.sfd-meta div{display:flex;gap:2mm}
.sfd-meta dt{color:#555}
.sfd-meta dd{margin:0;font-weight:600}
.sfd-block-title{margin:4mm 0 1.5mm;font-size:11pt;color:#205e58;break-after:avoid}
.sfd table{width:100%;border-collapse:collapse;margin:0 0 4mm;font-size:9pt}
.sfd th{padding:1.4mm 2mm;border:.2mm solid #b7c6c3;background:#e8f0ee;color:#173f3b;font-weight:600;text-align:left}
.sfd td{padding:1.2mm 2mm;border:.2mm solid #cdd6d4;vertical-align:top}
.sfd .l{text-align:left;overflow-wrap:anywhere}
.sfd .r{text-align:right;font-variant-numeric:tabular-nums}
.sfd .c{text-align:center}
.sfd thead{display:table-header-group}
.sfd tr{break-inside:avoid}
.sfd tfoot td{font-weight:650;background:#f4f8f7}
.sfd .sfd-summary{width:72mm;margin-left:auto}
.sfd .sfd-summary td{border-color:#cdd6d4}
.sfd-kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3mm;margin-bottom:4mm}
.sfd-kpi{border:.2mm solid #cfd8d6;border-radius:1.5mm;padding:2.5mm 3mm}
.sfd-kpi small{display:block;color:#555;font-size:8pt}
.sfd-kpi b{display:block;margin:.5mm 0;font-size:14pt}
.sfd-kpi span{font-size:8pt;font-weight:600}
.sfd .up{color:#1c7a50}
.sfd .down{color:#b3342a}
.sfd .flat{color:#666}
.sfd-notes{margin:3mm 0;white-space:pre-line}
.sfd-sign{display:grid;grid-template-columns:repeat(auto-fit,minmax(55mm,1fr));gap:8mm;margin-top:14mm;break-inside:avoid}
.sfd-sign div{padding-top:1mm;border-top:.25mm solid #333;color:#444;font-size:8.5pt}
.sfd-foot{margin-top:6mm;padding-top:2mm;border-top:.2mm solid #ddd;color:#666;font-size:8pt;white-space:pre-line}
.sfd-foot p{margin:0 0 1mm}
.sfd-watermark{position:absolute;top:35%;left:0;right:0;z-index:2;text-align:center;font-size:80pt;font-weight:700;letter-spacing:.05em;color:rgba(32,94,88,.07);transform:rotate(-24deg);pointer-events:none}
@media print{.sfd-watermark{position:fixed;top:40%}}
.sfd-sheet{display:grid;overflow:hidden;break-after:page}
.sfd-sheet:last-child{break-after:auto}
.sfd-tag{position:relative;display:flex;flex-direction:column;justify-content:space-between;gap:calc(var(--u) * .8);padding:calc(var(--u) * 1.8);overflow:hidden;border:.15mm dashed #b8b8b8;line-height:1.15;break-inside:avoid}
.sfd-tag-name{max-height:calc(var(--u) * 12);overflow:hidden;font-size:calc(var(--u) * 3.4);font-weight:600}
.sfd-tag-price{font-size:calc(var(--u) * 8.5);font-weight:700;line-height:1}
.sfd-tag-sku{color:#444;font-size:calc(var(--u) * 2.6)}
.sfd-tag-code{display:flex;flex-direction:column;justify-content:flex-end;align-items:flex-start}
.sfd-tag .sfd-code{display:block;width:100%;height:calc(var(--u) * 9)}
.sfd-tag .sfd-qr{width:calc(var(--u) * 14);height:calc(var(--u) * 14)}
.sfd-code-text{align-self:center;margin-top:calc(var(--u) * .3);font:calc(var(--u) * 2.5)/1 Consolas,"Courier New",monospace;letter-spacing:.06em}
`;

/**
 * CSS-строка в кавычках: обратная косая и кавычки экранируются, переводы строк заменяются пробелом,
 * а «<», «>» и «&» записываются кодами, чтобы текст пользователя не мог закрыть элемент <style>.
 */
export const cssString = (s: string) => {
  const escaped = s
    .replace(/[\\"]/g, "\\$&")
    .replace(/[\r\n]+/g, " ")
    .replace(/[<>&]/g, (c) => "\\" + c.charCodeAt(0).toString(16) + " ");
  return `"${escaped}"`;
};
