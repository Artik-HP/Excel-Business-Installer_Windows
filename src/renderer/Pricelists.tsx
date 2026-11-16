import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";
import { useEffect, useState } from "react";
import type { Product } from "../shared/contracts";
import {
  markupScopes,
  priceCurrencies,
  roundings,
  type ExchangeRateRow,
  type MarkupRuleRow,
  type MarkupScope,
  type PriceCurrency,
  type PricelistRollbackResult,
  type PricelistRun,
  type Rounding,
} from "../shared/pricelist";
import { applyMarkup } from "../core/markup";
import { scaled } from "../core/numbers";
import { HISTORY_LIST } from "../shared/limits";
import type { Key } from "./i18n";
import { ImportTab, fmtRate } from "./PricelistImport";
import { Field, MoreRows, Table, useUI, errorText } from "./ui";

// Раздел «Прайс-листы»: импорт, курсы валют, правила наценки, история импорта.
const swallow = () => {};
type Tab = "import" | "rates" | "markup" | "history";
const tabs: [Tab, Key][] = [
  ["import", "plTabImport"],
  ["rates", "plTabRates"],
  ["markup", "plTabMarkup"],
  ["history", "plTabHistory"],
];
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function PricelistsPage() {
  const { t } = useUI();
  const [tab, setTab] = useState<Tab>("import");
  const [done, setDone] = useState<PricelistRun | null>(null);
  return (
    <div className="pricelists-page">
      <div className="tabs" role="tablist">
        {tabs.map(([k, label]) => (
          <button data-help-key={label} data-help-id="Pricelists.001"
            key={k}
            role="tab"
            aria-selected={tab === k}
            className={tab === k ? "active" : ""}
            onClick={() => setTab(k)}
          >
            {t(label)}
          </button>
        ))}
      </div>
      {tab === "import" && (
        <>
          {done && <AppliedNotice run={done} />}
          <ImportTab onApplied={setDone} />
        </>
      )}
      {tab === "rates" && <RatesTab />}
      {tab === "markup" && <MarkupTab />}
      {tab === "history" && <RunsTab />}
    </div>
  );
}

function runText(run: PricelistRun, t: (k: Key) => string): string {
  const s = run.summary;
  return [
    `${s.supplierPrices} ${t("plSumPrices")}`,
    s.costs ? `${s.costs} ${t("plSumCosts")}` : "",
    s.retail ? `${s.retail} ${t("plSumRetail")}` : "",
    s.created ? `${s.created} ${t("plSumCreated")}` : "",
    s.aliases ? `${s.aliases} ${t("plSumAliases")}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
function AppliedNotice({ run }: { run: PricelistRun }) {
  const { t } = useUI();
  return (
    <p className="notice" role="status">
      {t("plApplied")}: {run.supplierName} — {runText(run, t)}
    </p>
  );
}

function RatesTab() {
  const { t, act, busy, data } = useUI();
  const [rows, setRows] = useState<ExchangeRateRow[]>([]);
  const [currency, setCurrency] = useState<PriceCurrency>("USD");
  const [day, setDay] = useState(today());
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const base = data.settings.currency ?? "UAH";
  useEffect(() => {
    void act<ExchangeRateRow[]>("rates", {}).then(setRows).catch(swallow);
  }, [data]);
  const fail = (e: unknown) =>
    setError(errorText(e));
  return (
    <section className="panel">
      <p className="footnote">
        {t("plRatesHint")} ({base})
      </p>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="form-grid">
        <Field label={t("plRateCurrency")}>
          <select data-help-id="Pricelists.002"
            value={currency}
            onChange={(e) => setCurrency(e.target.value as PriceCurrency)}
          >
            {priceCurrencies
              .filter((c) => c !== base)
              .map((c) => (
                <option key={c}>{c}</option>
              ))}
          </select>
        </Field>
        <Field label={t("plRateDay")}>
          <GuidedInput data-help-id="Pricelists.003"
            type="date"
            value={day}
            onChange={(e) => setDay(e.target.value)}
          />
        </Field>
        <Field label={t("plRateValue")}>
          <GuidedInput data-help-id="Pricelists.004"
            inputMode="decimal"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </Field>
        <Field label={t("plNote")}>
          <GuidedInput data-help-id="Pricelists.005"
            value={note}
            maxLength={200}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
      </div>
      <div className="toolbar">
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!value.trim()) ? "Заполните обязательные значения этой формы и проверьте их допустимость." : (!day) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="Pricelists.006"
          className="primary"
          disabled={busy || !value.trim() || !day}
          onClick={() => {
            setError("");
            void act<ExchangeRateRow[]>("rateSave", {
              currency,
              day,
              rate: scaled(value, 6),
              note,
            })
              .then((r) => {
                setRows(r);
                setValue("");
                setNote("");
              })
              .catch(fail);
          }}
        >
          {t("plRateAdd")}
        </HelpButton>
      </div>
      {!rows.length ? (
        <p>{t("plRateNone")}</p>
      ) : (
        <Table
          headers={[
            t("plRateDay"),
            t("plRateCurrency"),
            t("plRateValue"),
            t("plNote"),
            t("actions"),
          ]}
          rows={rows.map((r) => [
            r.day,
            r.currency,
            fmtRate(r.rate),
            r.note || "—",
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Pricelists.007"
              key="d"
              disabled={busy}
              aria-label={`${t("ruleRemove")} ${r.currency} ${r.day}`}
              onClick={() =>
                void act<ExchangeRateRow[]>("rateDelete", {
                  currency: r.currency,
                  day: r.day,
                })
                  .then(setRows)
                  .catch(fail)
              }
            >
              {t("ruleRemove")}
            </HelpButton>,
          ])}
        />
      )}
    </section>
  );
}

const roundingKey = (r: Rounding): Key =>
  `plRound_${r === "0.10" ? "dime" : r}` as Key;
/** «-5» → -500: процент в сотых долях. */
function basisPoints(text: string): number {
  const negative = text.trim().startsWith("-");
  const v = scaled(text.replace("-", "").trim() || "0", 2);
  return negative ? -v : v;
}

function MarkupTab() {
  const { t, act, busy, data, money } = useUI();
  const [rows, setRows] = useState<MarkupRuleRow[]>([]);
  const [scope, setScope] = useState<MarkupScope>("all");
  const [target, setTarget] = useState("");
  const [percent, setPercent] = useState("25");
  const [rounding, setRounding] = useState<Rounding>("none");
  const [note, setNote] = useState("");
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Product[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    void act<MarkupRuleRow[]>("markups", {}).then(setRows).catch(swallow);
  }, [data]);
  useEffect(() => {
    if (scope !== "product" || !query.trim()) {
      setFound([]);
      return;
    }
    const timer = setTimeout(() => {
      void act<Product[]>("productSearch", { search: query })
        .then(setFound)
        .catch(swallow);
    }, 250);
    return () => clearTimeout(timer);
  }, [scope, query]);
  const fail = (e: unknown) =>
    setError(errorText(e));
  let example = "—";
  try {
    example = money(applyMarkup(10000, basisPoints(percent), rounding));
  } catch {
    /* не число — пример не показываем */
  }
  const targetField =
    scope === "all" ? null : (
      <Field label={t("plTarget")}>
        {scope === "supplier" ? (
          <select data-help-id="Pricelists.008" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">—</option>
            {data.suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        ) : scope === "category" ? (
          <select data-help-id="Pricelists.009" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">—</option>
            {data.categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        ) : (
          <>
            <GuidedInput data-help-id="Pricelists.010"
              placeholder={t("stFindProduct")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select data-help-id="Pricelists.011" value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">—</option>
              {found.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} · {p.name}
                </option>
              ))}
            </select>
          </>
        )}
      </Field>
    );
  return (
    <section className="panel">
      <p className="footnote">{t("plMarkupHint")}</p>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="form-grid">
        <Field label={t("plScope")}>
          <select data-help-id="Pricelists.012"
            value={scope}
            onChange={(e) => {
              setScope(e.target.value as MarkupScope);
              setTarget("");
            }}
          >
            {markupScopes.map((s) => (
              <option key={s} value={s}>
                {t(`plScope_${s}` as Key)}
              </option>
            ))}
          </select>
        </Field>
        {targetField}
        <Field label={t("plPercent")}>
          <GuidedInput data-help-id="Pricelists.013"
            inputMode="decimal"
            value={percent}
            onChange={(e) => setPercent(e.target.value)}
          />
        </Field>
        <Field label={t("plRounding")}>
          <select data-help-id="Pricelists.014"
            value={rounding}
            onChange={(e) => setRounding(e.target.value as Rounding)}
          >
            {roundings.map((r) => (
              <option key={r} value={r}>
                {t(roundingKey(r))}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("plNote")}>
          <GuidedInput data-help-id="Pricelists.015"
            value={note}
            maxLength={200}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
      </div>
      <p className="footnote">{t("plMarkupExample").replace("{n}", example)}</p>
      <div className="toolbar">
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ((scope !== "all" && !target)) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="Pricelists.016"
          className="primary"
          disabled={busy || (scope !== "all" && !target)}
          onClick={() => {
            setError("");
            void act<MarkupRuleRow[]>("markupSave", {
              scope,
              target,
              percent: basisPoints(percent),
              rounding,
              note,
            })
              .then(setRows)
              .catch(fail);
          }}
        >
          {t("plMarkupAdd")}
        </HelpButton>
      </div>
      {!rows.length ? (
        <p>{t("plMarkupNone")}</p>
      ) : (
        <Table
          headers={[
            t("plScope"),
            t("plTarget"),
            t("plPercent"),
            t("plRounding"),
            t("plNote"),
            t("actions"),
          ]}
          rows={rows.map((r) => [
            t(`plScope_${r.scope}` as Key),
            r.scope === "all" ? "—" : r.targetName,
            `${(r.percent / 100).toLocaleString(document.documentElement.lang || undefined)}%`,
            t(roundingKey(r.rounding)),
            r.note || "—",
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Pricelists.017"
              key="d"
              disabled={busy}
              onClick={() =>
                void act<MarkupRuleRow[]>("markupDelete", { id: r.id })
                  .then(setRows)
                  .catch(fail)
              }
            >
              {t("ruleRemove")}
            </HelpButton>,
          ])}
        />
      )}
    </section>
  );
}

function RunsTab() {
  const { t, act, busy, confirm, data } = useUI();
  const [runs, setRuns] = useState<PricelistRun[]>([]);
  // Журнал отдаёт самые новые импорты не больше `limit`; «ровно столько, сколько запрошено» значит «возможно, есть ещё».
  const [limit, setLimit] = useState<number>(HISTORY_LIST.pricelistRuns.page);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const load = () =>
    void act<PricelistRun[]>("pricelistRuns", { limit })
      .then(setRuns)
      .catch(swallow);
  useEffect(load, [data, limit]);
  return (
    <section className="panel no-padding">
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {!runs.length ? (
        <p className="pad">{t("plHistoryNone")}</p>
      ) : (
        <Table
          headers={[
            t("date"),
            t("supplier"),
            t("plFile"),
            t("plSummary"),
            t("status"),
            t("actions"),
          ]}
          rows={runs.map((r) => [
            new Date(r.created).toLocaleString(),
            r.supplierName,
            r.file,
            runText(r, t),
            <span
              key="s"
              className={"badge " + (r.status === "applied" ? "green" : "")}
            >
              {t(r.status === "applied" ? "plAppliedStatus" : "plRolledBack")}
            </span>,
            r.status === "applied" ? (
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Pricelists.018"
                key="b"
                disabled={busy}
                onClick={() =>
                  void (async () => {
                    setError("");
                    if (!(await confirm(t("plRollbackConfirm")))) return;
                    const result = await act<PricelistRollbackResult>(
                      "pricelistRollback",
                      { id: r.id, confirm: true },
                    );
                    setMessage(
                      t("plRollbackDone")
                        .replace("{a}", String(result.restored))
                        .replace("{b}", String(result.conflicts))
                        .replace("{c}", String(result.archived)),
                    );
                    load();
                  })().catch((e) =>
                    setError(errorText(e)),
                  )
                }
              >
                {t("plRollback")}
              </HelpButton>
            ) : (
              "—"
            ),
          ])}
        />
      )}
      <MoreRows
        shown={runs.length}
        limit={limit}
        max={HISTORY_LIST.pricelistRuns.max}
        onMore={() =>
          setLimit((n) =>
            Math.min(
              n + HISTORY_LIST.pricelistRuns.page,
              HISTORY_LIST.pricelistRuns.max,
            ),
          )
        }
      />
    </section>
  );
}
