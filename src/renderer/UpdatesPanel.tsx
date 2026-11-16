import { useState } from "react";
import type { UpdateDownload, UpdateRelease } from "../shared/updates";
import { HelpButton } from "./HoverHelp";
import { errorText, useUI } from "./ui";

export function UpdatesPanel() {
  const { act, busy, confirm, session } = useUI();
  const [release, setRelease] = useState<UpdateRelease | null>(null);
  const [download, setDownload] = useState<UpdateDownload | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const owner = !session.protected || session.user?.role === "owner";
  const run = async (fn: () => Promise<void>) => { setError(""); setMessage(""); try { await fn(); } catch (e) { setError(errorText(e)); } };
  return <section className="panel" aria-label="Обновления и диагностика">
    <h2>Обновления и диагностика</h2>
    <p>Проверка выполняется по вашему запросу. Перед установкой программа проверяет файл и создаёт резервную копию.</p>
    <div className="toolbar">
      <HelpButton data-help-id="UpdatesPanel.001" disabled={busy} data-help-disabled-reason="Дождитесь завершения текущей операции." onClick={() => void run(async () => {
        setDownload(null); const result = await act<UpdateRelease | null>("updateCheck"); setRelease(result);
        setMessage(!result ? "Опубликованных стабильных релизов пока нет или репозиторий закрыт." : result.available ? "Доступна новая версия." : "Более новой стабильной версии нет.");
      })}>Проверить обновления</HelpButton>
      <HelpButton data-help-id="UpdatesPanel.002" disabled={busy} data-help-disabled-reason="Дождитесь завершения текущей операции." onClick={() => void run(async () => {
        const result = await act<{ saved: boolean } | null>("diagnosticsExport"); if (result?.saved) setMessage("Диагностический отчёт сохранён. Вы можете просмотреть его перед отправкой в поддержку.");
      })}>Сохранить диагностику</HelpButton>
    </div>
    {message && <p role="status">{message}</p>}{error && <p role="alert" className="error-text">{error}</p>}
    {release && <>
      <p>Текущая версия: {release.current}. Опубликована: {release.version} ({new Date(release.publishedAt).toLocaleDateString()}).</p>
      <pre style={{ whiteSpace: "pre-wrap", maxHeight: 240, overflow: "auto" }}>{release.notes || "Описание изменений не указано."}</pre>
      {release.available && release.assets.map(asset => <div className="toolbar" key={asset.id}>
        <span>{asset.name} · {(asset.bytes / 1048576).toFixed(1)} МБ</span>
        <HelpButton data-help-id="UpdatesPanel.003" disabled={busy || !asset.sha256} data-help-disabled-reason={!asset.sha256 ? "GitHub не предоставил SHA-256 этого файла: безопасная загрузка недоступна." : "Дождитесь завершения текущей операции."} onClick={() => void run(async () => { setDownload(await act<UpdateDownload>("updateDownload", { asset: asset.id })); })}>Загрузить и проверить</HelpButton>
      </div>)}
    </>}
    {download && <>
      <p>SHA-256 проверен: <code style={{ overflowWrap: "anywhere" }}>{download.sha256}</code></p>
      <p>Подпись: {download.signature === "valid" ? `действительна (${download.publisher})` : download.signature === "unsigned" ? "установщик не подписан" : download.signature === "invalid" ? "недействительна — установка запрещена" : "не удалось проверить"}.</p>
      <HelpButton data-help-id="UpdatesPanel.004" disabled={busy || !owner || download.signature === "invalid"} data-help-disabled-reason={!owner ? "Устанавливать обновления может владелец приложения." : "Дождитесь завершения операции; недействительная подпись запрещает установку."} onClick={() => void run(async () => {
        if (!await confirm("Создать проверенную копию данных и запустить установщик? Перед продолжением сохраните открытые рабочие сеансы. " + (download.signature === "valid" ? "" : "Издатель этого установщика не подтверждён цифровой подписью. Продолжайте только если доверяете релизу."))) return;
        await act("updateInstall", { download: download.id, confirmed: true });
      })}>Создать копию и установить</HelpButton>
    </>}
  </section>;
}
