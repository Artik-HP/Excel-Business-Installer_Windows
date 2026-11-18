import { useEffect, useState, type ReactNode } from "react";
import type { BackupComponent, BackupList, BackupPolicy, BackupPreview, BackupRestoreResult } from "../shared/backups";
import { Field, Modal, errorText, useUI } from "./ui";
import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";

const componentNames: Record<BackupComponent, string> = {
  database: "Полная база: товары, документы, история, правила и сценарии",
  preferences: "Настройки языка, темы, валюты и экспорта CSV",
  templates: "Схемы импорта (совпадающие имена будут заменены)",
  files: "Выбранные таблицы в отдельный новый каталог",
};
const sizeLabel = (bytes: number) => `${(bytes / 1024 / 1024).toLocaleString("ru-RU", { maximumFractionDigits: 2 })} МиБ`;

/** Recovery always starts from a fresh verified preview, followed by a distinct confirmation. */
export function BackupCenter({ children }: { children?: ReactNode }) {
  const { act, busy, confirm, data } = useUI();
  const [list, setList] = useState<BackupList | null>(null);
  const [policy, setPolicy] = useState<BackupPolicy | null>(null);
  const [includeFiles, setIncludeFiles] = useState(false);
  const [preview, setPreview] = useState<BackupPreview | null>(null);
  const [components, setComponents] = useState<BackupComponent[]>(["database"]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const locked = busy || pending;
  const reload = async () => {
    const next = await window.storeflow.call<BackupList>("backupCenterList", {});
    setList(next); setPolicy(next.policy);
  };
  useEffect(() => {
    let live = true;
    void window.storeflow.call<BackupList>("backupCenterList", {}).then(value => {
      if (live) { setList(value); setPolicy(value.policy); }
    }, reason => { if (live) setError(errorText(reason)); });
    return () => { live = false; };
  }, [data.demo]);
  const run = async (operation: () => Promise<void>) => {
    if (locked) return;
    setPending(true); setError(""); setMessage("");
    try { await operation(); } catch (reason) { setError(errorText(reason)); }
    finally { setPending(false); }
  };
  const toggle = (component: BackupComponent) => {
    setComponents(value => value.includes(component) ? value.filter(item => item !== component) : [...value, component]);
  };
  return <section className="panel" aria-label="Центр резервного копирования и восстановления">
    <h2>Резервные копии и восстановление</h2>
    <p>Проверенные копии текущего {data.demo ? "демонстрационного" : "рабочего"} профиля. База сохраняет документы, историю, правила и схемы импорта. Токены подключений и закрытые ключи остаются в защищённом хранилище этого компьютера.</p>
    {error && <p className="error-text" role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {list?.lastError && <p role="status">Последняя фоновая операция: {list.lastError}</p>}
    <div className="toolbar">
      <Field label="Включить выбранные Excel/CSV/ODS-файлы">
        <GuidedInput data-help-topic="backup" data-help-id="BackupCenter.001" data-help-disabled-reason={locked ? "Дождитесь завершения текущей операции." : ""} type="checkbox" checked={includeFiles} disabled={locked} onChange={event => setIncludeFiles(event.target.checked)} />
      </Field>
      <HelpButton data-help-topic="backup" data-help-id="BackupCenter.002" data-help-disabled-reason={locked ? "Дождитесь завершения текущей операции." : ""} title="Создаёт локальный архив, проверяет контрольные суммы и целостность SQLite. При выборе файлов откроется системный диалог; облако не используется." disabled={locked} onClick={() => void run(async () => {
        const result = await act<{ id: string } | null>("backupCenterCreate", { includeFiles });
        if (result) { setMessage(`Копия создана и проверена: ${result.id}`); await reload(); }
      })}>Создать проверенную копию</HelpButton>
      <HelpButton data-help-topic="backup" data-help-id="BackupCenter.003" data-help-disabled-reason={locked ? "Дождитесь завершения текущей операции." : ""} title="Перечитывает список локальных копий и текущую политику хранения." disabled={locked} onClick={() => void run(reload)}>Обновить список</HelpButton>
    </div>
    {list && <p className="footnote">Копий: {list.items.length}. Занято: {sizeLabel(list.totalBytes)}. Это локальные копии; для защиты от поломки диска сохраните отдельную копию на другом носителе через прежнюю команду экспорта базы.</p>}
    {children}
    <div className="table-scroll">
      <table>
        <caption>Доступные резервные копии текущего профиля</caption>
        <thead><tr><th scope="col">Файл</th><th scope="col">Создан</th><th scope="col">Размер</th><th scope="col">Тип</th><th scope="col">Действия</th></tr></thead>
        <tbody>{list?.items.map(item => <tr key={item.id}>
          <td>{item.id}</td><td>{new Date(item.created).toLocaleString()}</td><td>{sizeLabel(item.bytes)}</td><td>{item.automatic ? "Автоматическая" : "Ручная / контрольная"} · {item.format === "bundle" ? "Архив" : "SQLite"}</td>
          <td><div className="row-actions">
            <HelpButton data-help-topic="backup" data-help-id="BackupCenter.004" data-help-disabled-reason={locked ? "Дождитесь завершения текущей операции." : ""} title="Читает копию без изменения рабочих данных и проверяет формат, контрольные суммы, структуру базы, документы и остатки." disabled={locked} onClick={() => void run(async () => {
              await act("backupCenterVerify", { id: item.id }); setMessage(`Целостность подтверждена: ${item.id}`);
            })}>Проверить</HelpButton>
            <HelpButton data-help-topic="backup" data-help-id="BackupCenter.005" data-help-disabled-reason={locked ? "Дождитесь завершения текущей операции." : ""} title="Проверяет архив и показывает состав и количество записей. До отдельного подтверждения текущие данные не меняются." disabled={locked} onClick={() => void run(async () => {
              const value = await act<BackupPreview>("backupCenterPreview", { id: item.id }); setComponents(["database"]); setPreview(value);
            })}>Предпросмотр восстановления</HelpButton>
          </div></td>
        </tr>)}</tbody>
      </table>
      {list?.items.length === 0 && <p>Копий пока нет. Создайте первую проверенную копию.</p>}
    </div>
    {policy && <details><summary data-help-id="BackupCenter.016" data-help-topic="backup">Расписание и срок хранения</summary><fieldset disabled={locked}>
      <legend>Автоматические копии и хранение</legend>
      <p className="footnote">Расписание действует, пока StoreFlow запущен. Файлы Excel включаются только при ручном выборе. Ротация затрагивает собственные автоматические архивы текущего режима; ручные копии, предыдущие миграции и копии перед восстановлением сохраняются.</p>
      <Field label="Создавать автоматически"><GuidedInput data-help-topic="backup" data-help-id="BackupCenter.006" data-help-disabled-reason={locked ? "Дождитесь завершения текущей операции." : ""} type="checkbox" checked={policy.enabled} onChange={event => setPolicy({ ...policy, enabled: event.target.checked })} /></Field>
      <Field label="Интервал, часов (1–168)"><GuidedInput data-help-topic="backup" data-help-id="BackupCenter.007" data-help-disabled-reason={locked ? "Дождитесь завершения текущей операции." : ""} type="number" min={1} max={168} value={policy.intervalHours} onChange={event => setPolicy({ ...policy, intervalHours: Number(event.target.value) })} /></Field>
      <Field label="Хранить дней (1–3650)"><GuidedInput data-help-topic="backup" data-help-id="BackupCenter.008" data-help-disabled-reason={locked ? "Дождитесь завершения текущей операции." : ""} type="number" min={1} max={3650} value={policy.keepDays} onChange={event => setPolicy({ ...policy, keepDays: Number(event.target.value) })} /></Field>
      <Field label="Не больше автоматических копий (1–1000)"><GuidedInput data-help-topic="backup" data-help-id="BackupCenter.009" data-help-disabled-reason={locked ? "Дождитесь завершения текущей операции." : ""} type="number" min={1} max={1000} value={policy.keepCount} onChange={event => setPolicy({ ...policy, keepCount: Number(event.target.value) })} /></Field>
      <Field label="Лимит автоматических копий, МиБ (32–102400)"><GuidedInput data-help-topic="backup" data-help-id="BackupCenter.010" data-help-disabled-reason={locked ? "Дождитесь завершения текущей операции." : ""} type="number" min={32} max={102400} value={policy.maxMiB} onChange={event => setPolicy({ ...policy, maxMiB: Number(event.target.value) })} /></Field>
      <p className="footnote">Последняя проверенная автоматическая копия сохраняется, даже если её размер превышает лимит.</p>
      <HelpButton data-help-topic="backup" data-help-id="BackupCenter.011" data-help-disabled-reason={locked ? "Дождитесь завершения текущей операции." : ""} title="Сохраняет интервал и пределы хранения. Удаление старых автоматических архивов начнётся после успешного создания и проверки следующей копии." disabled={locked} onClick={() => void run(async () => {
        const value = await act<BackupPolicy>("backupCenterPolicy", { policy }); setPolicy(value); setMessage("Политика резервного копирования сохранена."); await reload();
      })}>Сохранить политику</HelpButton>
    </fieldset></details>}
    {preview && <Modal title="Предпросмотр восстановления" close={() => { if (!pending) setPreview(null); }}>
      <p><b>{preview.id}</b><br />Состояние от {new Date(preview.created).toLocaleString()} · схема {preview.schema} · {preview.kind === "demo" ? "демо" : "рабочая база"}</p>
      <p>Товаров: {preview.counts.products}; документов: {preview.counts.documents}; схем импорта: {preview.counts.templates}; настроек: {preview.counts.preferences}; таблиц: {preview.counts.files}.</p>
      {preview.warnings.map(warning => <p key={warning}>{warning}</p>)}
      <p className="footnote">Целостность копии проверена {new Date(preview.verifiedAt).toLocaleString()}. SHA-256: {preview.sha256}. Подтверждение действует 5 минут и отменяется при изменении копии.</p>
      <fieldset disabled={locked}><legend>Что восстановить</legend>
        {preview.components.map(component => <Field key={component} label={componentNames[component]}><GuidedInput data-help-topic="backup" data-help-id="BackupCenter.012" data-help-disabled-reason={locked ? "Дождитесь завершения текущей операции." : ""} type="checkbox" checked={components.includes(component)} onChange={() => toggle(component)} /></Field>)}
      </fieldset>
      {preview.files.length > 0 && <details><summary data-help-topic="backup" data-help-id="BackupCenter.013" data-help-disabled-reason={locked ? "Дождитесь завершения текущей операции." : ""}>Выбранные таблицы</summary><ul>{preview.files.map((name, index) => <li key={`${index}:${name}`}>{name}</li>)}</ul></details>}
      <div className="modal-actions">
        <HelpButton data-help-topic="backup" data-help-id="BackupCenter.014" data-help-disabled-reason={locked ? "Дождитесь завершения текущей операции." : ""} title="Закрывает предпросмотр без изменения рабочих данных." disabled={locked} onClick={() => setPreview(null)}>Отмена</HelpButton>
        <HelpButton data-help-topic="backup" data-help-id="BackupCenter.015" data-help-disabled-reason={locked ? "Дождитесь завершения текущей операции." : ""} title="После отдельного подтверждения перепроверяет копию, сохраняет точку возврата и восстанавливает выбранные компоненты. Исходные таблицы не перезаписываются." className="primary" disabled={locked || !components.length || preview.kind !== (data.demo ? "demo" : "real")} onClick={() => void run(async () => {
          const selected = components.map(item => componentNames[item]).join(", ");
          const date = new Date(preview.created).toLocaleString();
          if (!await confirm(`Восстановить из копии от ${date}? Будут восстановлены: ${selected}.${components.includes("database") ? " Перед заменой базы будет создана проверенная копия для возврата." : ""}`)) return;
          const result = await act<BackupRestoreResult>("backupCenterRestore", { token: preview.token, components, confirmed: true });
          setPreview(null);
          setMessage(`Восстановлено ${new Date(result.restoredAt).toLocaleString()} из копии от ${new Date(result.archiveCreated).toLocaleString()}. ${result.restored.map(item => componentNames[item]).join(", ")}.${result.rollback ? ` Копия до восстановления: ${result.rollback}.` : ""}${result.recoveredFiles.length ? ` Таблицы: ${result.recoveredFiles.join(", ")}.` : ""}`);
          await reload();
        })}>Подтвердить восстановление</HelpButton>
      </div>
    </Modal>}
  </section>;
}
