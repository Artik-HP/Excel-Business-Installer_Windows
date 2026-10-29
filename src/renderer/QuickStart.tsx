import { useState } from "react";
import { Check } from "lucide-react";
import type { Key } from "./i18n";
import { useUI } from "./ui";

// «Быстрый старт» на главной: четыре шага, после которых в программе есть что смотреть. Отметки считаются по данным
// (магазин, товары, остатки, продажи), поэтому не надо ничего ставить вручную. Карточка исчезает, когда все шаги
// выполнены, а раньше её можно скрыть; в демонстрационной базе она не нужна. Выбор «скрыть» помнит окно.
const HIDDEN = "storeflow.quickstart.hidden";

export function QuickStart() {
  const { t, data, navigate } = useUI();
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(HIDDEN) === "1";
    } catch {
      return false;
    }
  });
  const steps: { done: boolean; title: Key; hint: Key; path: string; to: Key }[] = [
    { done: data.stores.length > 0, title: "gdQsStep1", hint: "gdQsHint1", path: `${t("stores")} → ${t("newStore")}`, to: "stores" },
    { done: data.productCount > 0, title: "gdQsStep2", hint: "gdQsHint2", path: `${t("products")} → ${t("newProduct")}`, to: "products" },
    {
      done: data.balances.some((b) => b.qty > 0),
      title: "gdQsStep3",
      hint: "gdQsHint3",
      path: `${t("stock")} → ${t("stockOperation")} → ${t("receipt")}`,
      to: "stock",
    },
    { done: data.metrics.sales > 0, title: "gdQsStep4", hint: "gdQsHint4", path: `${t("sales")} → ${t("newSale")}`, to: "sales" },
  ];
  const done = steps.filter((step) => step.done).length;
  if (data.demo || hidden || done === steps.length) return null;
  return (
    <section className="panel quickstart" aria-labelledby="qs-title">
      <div className="qs-head">
        <div>
          <h2 id="qs-title">{t("gdQsTitle")}</h2>
          <p className="footnote">{t("gdQsLead")}</p>
        </div>
        <span className="qs-progress" role="status">
          {t("gdQsProgress").replace("{done}", String(done)).replace("{total}", String(steps.length))}
        </span>
      </div>
      <ol className="qs-steps">
        {steps.map((step, i) => (
          <li key={step.title} className={step.done ? "qs-step done" : "qs-step"}>
            <span className="qs-mark" aria-hidden="true">
              {step.done ? <Check size={15} /> : i + 1}
            </span>
            <strong>{t(step.title)}</strong>
            <span className="qs-hint">{t(step.hint)}</span>
            <code className="qs-path">{step.path}</code>
            {step.done ? (
              <span className="qs-done">{t("gdQsDone")}</span>
            ) : (
              <button aria-label={`${t("gdQsOpen")}: ${t(step.title)}`} onClick={() => navigate(step.to)}>
                {t("gdQsOpen")}
              </button>
            )}
          </li>
        ))}
      </ol>
      <div className="toolbar qs-foot">
        <button onClick={() => navigate("help")}>{t("gdQsGuide")}</button>
        <button onClick={() => navigate("settings")}>{t("gdQsBackup")}</button>
        <button
          onClick={() => {
            try {
              localStorage.setItem(HIDDEN, "1");
            } catch {
              // память окна недоступна: карточка скроется до перезапуска
            }
            setHidden(true);
          }}
        >
          {t("gdQsHide")}
        </button>
      </div>
    </section>
  );
}
