import { useEffect, useState } from "react";
import type { LlmConfig, LlmModel, LlmUsage } from "../shared/integrations";
import { Field, useUI, errorText } from "./ui";
import { HelpButton } from "./HoverHelp";

export function ModelPolicy({ config, patch, dirty }: { config: LlmConfig; patch: (change: Partial<LlmConfig>) => void; dirty: boolean }) {
  const { act, busy } = useUI();
  const [models, setModels] = useState<LlmModel[]>([]), [usage, setUsage] = useState<LlmUsage | null>(null), [error, setError] = useState(""), [loading, setLoading] = useState(false);
  useEffect(() => { let active = true; void window.storeflow.call<LlmUsage>("integrationUsage", {}).then(value => { if (active) setUsage(value); }).catch(e => { if (active) setError(errorText(e)); }); return () => { active = false; }; }, []);
  const load = async () => {
    setLoading(true); setError("");
    try { setModels(await act<LlmModel[]>("integrationModels", {})); setUsage(await act<LlmUsage>("integrationUsage", {})); }
    catch (e) { setError(errorText(e)); }
    finally { setLoading(false); }
  };
  return <fieldset>
    <legend>Модели, конфиденциальность и расходы AI</legend>
    <HelpButton data-help-disabled-reason="Дождитесь завершения операции, сохраните изменения и проверьте необходимые права и заполнение формы." data-help-id="ModelPolicy.001" data-help-topic="integration" disabled={busy || loading || dirty || !config.baseUrl} onClick={() => void load()}>{loading ? "Загрузка каталога…" : "Получить модели и тарифы через API"}</HelpButton>
    {models.length > 0 && <p className="footnote">Доступно моделей: {models.length}. Тарифы — сведения провайдера на момент загрузки.</p>}
    <div className="form-grid">
      {models.length > 0 && <Field label="Основная модель из каталога"><select data-help-id="ModelPolicy.002" data-help-topic="integration" value={config.model} onChange={e => patch({ model: e.target.value })}><option value={config.model}>{config.model || "Выберите модель"}</option>{models.filter(v => v.id !== config.model).map(model => <option value={model.id} key={model.id}>{model.name} · {model.id}</option>)}</select></Field>}
      <Field label="Резервная модель (при временном отказе)"><input data-help-id="ModelPolicy.003" data-help-topic="integration" value={config.fallbackModel ?? ""} maxLength={100} list="storeflow-fallback-models" onChange={e => patch({ fallbackModel: e.target.value })} /></Field>
      <datalist id="storeflow-fallback-models">{models.map(model => <option value={model.id} key={model.id}>{model.name}</option>)}</datalist>
      <Field label="Максимум токенов ответа (128–32768)"><input data-help-id="ModelPolicy.004" data-help-topic="integration" type="number" min={128} max={32768} value={config.maxTokens ?? ""} placeholder="По умолчанию для выбранной операции" onChange={e => patch({ maxTokens: e.target.value === "" ? undefined : Number(e.target.value) })} /></Field>
      <Field label="Дневной бюджет AI, USD (пусто — без локального лимита)"><input data-help-id="ModelPolicy.005" data-help-topic="integration" type="number" min={0} max={10000} step="0.01" value={config.dailyBudgetUsd ?? ""} onChange={e => patch({ dailyBudgetUsd: e.target.value === "" ? undefined : Number(e.target.value) })} /></Field>
    </div>
    <label className="inline-check"><input data-help-id="ModelPolicy.006" data-help-topic="integration" type="checkbox" checked={config.allowFileContent !== false} onChange={e => patch({ allowFileContent: e.target.checked })} />Разрешать отправку содержимого явно прикреплённых файлов модели</label>
    <p className="footnote">Если отправка файлов отключена, запросы с вложениями блокируются до обращения к провайдеру. Для локального лимита расходов сначала загрузите тарифы; перед каждым запросом программа резервирует консервативную оценку. Расходы других программ и дополнительные сборы провайдера учитываются только в его кабинете.</p>
    {usage && <p className="notice">Сегодня ({usage.day}): запросов с полученным ответом — {usage.requests}, входных токенов — {usage.promptTokens}, выходных — {usage.completionTokens}. Подтверждённая API стоимость — ${usage.costUsd.toFixed(6)}. Без сведений о стоимости — {usage.unknownCostRequests}; сохраняемый резерв — ${usage.reservedUsd.toFixed(6)}.</p>}
    {error && <p className="error-text" role="alert">{error}</p>}
  </fieldset>;
}
