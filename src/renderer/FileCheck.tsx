import { HelpButton } from "./HoverHelp";
import { useState } from "react";
import { fileOperations, type FileCheck, type FileOperation } from "../shared/file-check";
import { useUI, Modal, Field, errorText } from "./ui";
import { useGuidance } from "./guidance";

export function FileCheckButton() {
  const { data } = useUI(), guide = useGuidance();
  const [open, setOpen] = useState(false), [operation, setOperation] = useState<FileOperation>("view");
  const [result, setResult] = useState<FileCheck | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [sheet, setSheet] = useState(""), [store, setStore] = useState(""), [policy, setPolicy] = useState("create");
  const [mapping, setMapping] = useState<Record<string, string>>({}), [encoding, setEncoding] = useState("auto"), [delimiter, setDelimiter] = useState("auto");
  const [checkedParameters, setCheckedParameters] = useState("");
  const parameters = (selectedSheet = sheet, selectedMapping = mapping) => JSON.stringify([operation, selectedSheet, store, policy, encoding, delimiter, Object.entries(selectedMapping).sort(([a], [b]) => a.localeCompare(b))]);
  const check = async (other = false) => {
    setBusy(true); setError("");
    try {
      const next = await window.storeflow.call<FileCheck | null>("filePreflight", { operation, token: other ? undefined : result?.token, sheet: other ? undefined : sheet || undefined, mapping: other || !Object.keys(mapping).length ? undefined : mapping, store: store || undefined, policy, encoding, delimiter });
      if (next) {
        const selectedSheet = !other && next.sheets.some(s => s.name === sheet) ? sheet : next.sheets[0]?.name ?? "";
        setResult(next); setSheet(selectedSheet); setMapping(next.mapping);
        setCheckedParameters(parameters(selectedSheet, next.mapping));
      }
    } catch (e) { setError(errorText(e)); setCheckedParameters(""); }
    finally { setBusy(false); }
  };
  const current = result?.sheets.find(s => s.name === sheet);
  const stale = result && checkedParameters !== parameters();
  return <>
    <button data-help-id="FileCheck.001" type="button" onClick={() => setOpen(true)}>Проверить файл</button>
    {open && <Modal title="Проверка файла для операции" close={() => setOpen(false)} closeDisabled={busy}>
      <p>Проверка читает файл локально. Она не изменяет файл и базу, не отправляет содержимое модели.</p>
      <fieldset disabled={busy} className="formula-fields">
      <Field label="Операция проверки" help="fileCheck"><select data-help-id="FileCheck.002" value={operation} onChange={e => setOperation(e.target.value as FileOperation)}>{Object.entries(fileOperations).map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select></Field>
      {!["attachment", "trade", "preserve"].includes(operation) && <div className="form-grid"><Field label="Кодировка текстового файла" help="csv"><select data-help-id="FileCheck.003" value={encoding} onChange={e => setEncoding(e.target.value)}>{["auto", "utf-8", "windows-1251", "utf-16le", "koi8-u"].map(x => <option key={x} value={x}>{x === "auto" ? "Определить автоматически" : x}</option>)}</select></Field>
        <Field label="Разделитель текстового файла" help="csv"><select data-help-id="FileCheck.004" value={delimiter} onChange={e => setDelimiter(e.target.value)}>{["auto", ";", ",", "\t", "|"].map(x => <option key={x} value={x}>{x === "auto" ? "Определить автоматически" : x === "\t" ? "Табуляция" : x}</option>)}</select></Field></div>}
      {result && <>
        <p><strong>{result.name}</strong></p>
        {result.sheets.length > 0 && <Field label="Лист для проверки" help="column"><select data-help-id="FileCheck.005" value={sheet} onChange={e => { setSheet(e.target.value); setMapping({}); }}>{result.sheets.map(s => <option key={s.name}>{s.name}</option>)}</select></Field>}
        {current && ["catalog", "stock", "sales"].includes(operation) && <div className="form-grid">{["sku", "name", "quantity", "price", "cost", "date"].map(role => <Field key={role} label={({ sku: "Артикул", name: "Название", quantity: "Количество", price: "Цена", cost: "Себестоимость", date: "Дата" })[role] ?? role} help="column"><select data-help-id="FileCheck.006" value={mapping[role] ?? ""} onChange={e => setMapping(m => ({ ...m, [role]: e.target.value }))}><option value="">Не назначено</option>{current.headers.map(h => <option key={h}>{h}</option>)}</select></Field>)}</div>}
      </>}
      {["stock", "sales"].includes(operation) && <Field label="Магазин для импорта" help="sources"><select data-help-id="FileCheck.007" value={store} onChange={e => setStore(e.target.value)}><option value="">Выберите магазин</option>{data.stores.filter(s => s.active).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>}
      {operation === "catalog" && <Field label="Политика каталога" help="column"><select data-help-id="FileCheck.008" value={policy} onChange={e => setPolicy(e.target.value)}><option value="create">Создание новых товаров</option><option value="update">Подтверждённое обновление существующих</option></select></Field>}
      <div className="row-actions"><HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="FileCheck.009" disabled={busy} onClick={() => void check()}>{result ? "Проверить выбранные параметры" : "Выбрать и проверить файл"}</HelpButton>{result && <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="FileCheck.010" disabled={busy} onClick={() => void check(true)}>Выбрать другой файл</HelpButton>}</div>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {result && <section aria-label="Результат проверки файла" aria-live="polite">
        <h3>{busy ? "Выполняется проверка файла" : stale ? "Изменены параметры — повторите проверку" : result.status === "ready" ? "Проверенные требования выполнены" : result.status === "conditional" ? "Чтение прошло; требуется проверка полного плана" : "Для этой операции нужны исправления"}</h3>
        <p className="footnote">Результат для операции: {fileOperations[result.operation]}. При изменении любых параметров повторите проверку.</p>
        <ul>{result.checks.map((c, i) => <li key={i}><strong>{c.ok ? "✓" : "Требует исправления:"} {c.text}</strong>{(c.sheet || c.row || c.cell) && <p>{c.sheet ? `Лист: ${c.sheet}. ` : ""}{c.row ? `Строка: ${c.row}. ` : ""}{c.cell ? `Ячейка: ${c.cell}.` : ""}</p>}<p>{c.next}</p><button data-help-id="FileCheck.011" onClick={() => guide?.topic(c.topic)}>Подробнее в справке</button></li>)}</ul>
        <p className="footnote">{result.scope}</p>
      </section>}
    </Modal>}
  </>;
}
