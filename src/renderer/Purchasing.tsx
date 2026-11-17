import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";
import { useEffect, useState } from "react";
import type {
  PriceCompareRow,
  PurchaseDetail,
  ReorderGroup,
  ReorderLine,
  ReorderPlan,
} from "../shared/purchasing";
import { mulDiv, scaled } from "../core/numbers";
import { HISTORY_LIST } from "../shared/limits";
import type { Key } from "./i18n";
import { OrdersTab } from "./PurchaseOrders";
import { QueryStatus } from "./QueryStatus";
import { Field, MoreRows, Table, useUI, errorText } from "./ui";
import { useQueryState } from "./useQuery";

// Раздел «Закупки»: расчёт заказа, заказы поставщикам, сравнение цен.
type Tab = "plan" | "orders" | "compare";
const tabs: [Tab, Key][] = [
  ["plan", "poTabPlan"],
  ["orders", "poTabOrders"],
  ["compare", "poTabCompare"],
];

export function PurchasingPage() {
  const { t } = useUI();
  const [tab, setTab] = useState<Tab>("plan");
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="purchasing-page">
      <div className="tabs" role="tablist">
        {tabs.map(([k, label]) => (
          <button data-help-key={label} data-help-id="Purchasing.001"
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
      {tab === "plan" && (
        <PlanTab
          onOpen={(id) => {
            setOpen(id);
            setTab("orders");
          }}
        />
      )}
      {tab === "orders" && (
        <OrdersTab openId={open} onOpened={() => setOpen(null)} />
      )}
      {tab === "compare" && <CompareTab />}
    </div>
  );
}

const windows = [7, 30, 60, 90] as const;

function PlanTab({ onOpen }: { onOpen: (id: string) => void }) {
  const { t, act, data, busy, money, quantity } = useUI();
  const stores = data.stores.filter((s) => s.active);
  const [store, setStore] = useState(stores[0]?.id ?? "");
  const [windowDays, setWindowDays] = useState<(typeof windows)[number]>(30);
  const [coverDays, setCoverDays] = useState("14");
  const [lead, setLead] = useState("7");
  const [choice, setChoice] = useState<"primary" | "cheapest">("primary");
  const [budget, setBudget] = useState("");
  const [plan, setPlan] = useState<ReorderPlan | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [created, setCreated] = useState<{ id: string; number: string }[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!store && stores[0]) setStore(stores[0].id);
  }, [stores.length]);
  const fail = (e: unknown) =>
    setError(errorText(e));
  async function calculate() {
    setError("");
    setPlan(
      await act<ReorderPlan>("purchasePlan", {
        store,
        windowDays,
        coverDays: Number(coverDays || 0),
        defaultLeadDays: Number(lead || 0),
        supplierChoice: choice,
        budget: budget.trim() ? scaled(budget, 2) : undefined,
      }),
    );
    setEdits({});
    setSkip(new Set());
    setCreated([]);
  }
  const qtyOf = (l: ReorderLine): number => {
    const text = edits[l.product];
    if (text === undefined) return l.qty;
    try {
      return scaled(text || "0", 3);
    } catch {
      return 0;
    }
  };
  const included = (g: ReorderGroup) =>
    g.lines.filter((l) => !skip.has(l.product) && qtyOf(l) > 0);
  const totalOf = (g: ReorderGroup) =>
    included(g).reduce((s, l) => s + mulDiv(l.price, qtyOf(l), 1000), 0);
  async function create(g: ReorderGroup) {
    const lines = included(g).map((l) => ({
      product: l.product,
      qty: qtyOf(l),
      price: l.price,
    }));
    if (!lines.length || !plan) return;
    const d = await act<PurchaseDetail>("purchaseSave", {
      supplier: g.supplier,
      store: plan.store,
      lines,
    });
    setCreated((c) => [...c, { id: d.order.id, number: d.order.number }]);
  }
  const lineRow = (l: ReorderLine) => [
    <GuidedInput data-help-id="Purchasing.002"
      key="i"
      type="checkbox"
      aria-label={`${t("poInclude")} ${l.sku}`}
      checked={!skip.has(l.product)}
      onChange={(e) =>
        setSkip((s) => {
          const next = new Set(s);
          if (e.target.checked) next.delete(l.product);
          else next.add(l.product);
          return next;
        })
      }
    />,
    <code key="s">{l.sku}</code>,
    l.name,
    <span
      key="p"
      title={t("poStockBreakdown")
        .replace("{a}", quantity(l.onHand))
        .replace("{b}", quantity(l.reserved))
        .replace("{c}", quantity(l.incoming))
        .replace("{d}", quantity(l.expected))}
    >
      {quantity(l.position)}
    </span>,
    quantity(Math.round(l.avgDaily)),
    l.daysCover === null ? "—" : quantity(Math.round(l.daysCover * 10) * 100),
    quantity(l.rop),
    quantity(l.target),
    l.supplier === null ? (
      quantity(l.qty)
    ) : (
      <GuidedInput data-help-id="Purchasing.003"
        key="q"
        className="narrow"
        inputMode="decimal"
        aria-label={`${t("poColOrder")} ${l.sku}`}
        value={edits[l.product] ?? String(l.qty / 1000)}
        onChange={(e) =>
          setEdits((m) => ({ ...m, [l.product]: e.target.value }))
        }
      />
    ),
    money(l.price),
    money(mulDiv(l.price, qtyOf(l), 1000)),
    <span key="n" className="badges">
      <span className={"badge " + (l.reason === "outOfStock" ? "amber" : "")}>
        {t(`poReason_${l.reason}` as Key)}
      </span>
      {l.warnings.map((w) => (
        <span key={w} className="badge amber">
          {t(`poWarn_${w}` as Key)}
        </span>
      ))}
    </span>,
  ];
  const headers = [
    "",
    t("sku"),
    t("name"),
    t("poColStock"),
    t("poColPerDay"),
    t("poColDays"),
    t("poColRop"),
    t("poColTarget"),
    t("poColOrder"),
    t("poColPrice"),
    t("poColSum"),
    t("poColNotes"),
  ];
  return (
    <>
      <section className="panel">
        <p className="footnote">{t("poPlanHint")}</p>
        <div className="form-grid">
          <Field label={t("store")}>
            <select data-help-id="Purchasing.004" value={store} onChange={(e) => setStore(e.target.value)}>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("poWindow")}>
            <select data-help-id="Purchasing.005"
              value={windowDays}
              onChange={(e) =>
                setWindowDays(
                  Number(e.target.value) as (typeof windows)[number],
                )
              }
            >
              {windows.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("poCoverDays")}>
            <GuidedInput data-help-id="Purchasing.006"
              type="number"
              min={0}
              max={365}
              value={coverDays}
              onChange={(e) => setCoverDays(e.target.value)}
            />
          </Field>
          <Field label={t("poLeadDefault")}>
            <GuidedInput data-help-id="Purchasing.007"
              type="number"
              min={0}
              max={365}
              value={lead}
              onChange={(e) => setLead(e.target.value)}
            />
          </Field>
          <Field label={t("poChoice")}>
            <select data-help-id="Purchasing.008"
              value={choice}
              onChange={(e) => setChoice(e.target.value as typeof choice)}
            >
              <option value="primary">{t("poChoicePrimary")}</option>
              <option value="cheapest">{t("poChoiceCheapest")}</option>
            </select>
          </Field>
          <Field label={t("poBudget")}>
            <GuidedInput data-help-id="Purchasing.009"
              inputMode="decimal"
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
            />
          </Field>
        </div>
        <div className="toolbar">
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!store) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="Purchasing.010"
            className="primary"
            disabled={busy || !store}
            onClick={() => void calculate().catch(fail)}
          >
            {t("poCalculate")}
          </HelpButton>
        </div>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
      </section>
      {!!created.length && (
        <div className="notice" role="status">
          {t("poDraftCreated")}:{" "}
          {created.map((c) => (
            <button data-help-id="Purchasing.011" key={c.id} onClick={() => onOpen(c.id)}>
              {c.number}
            </button>
          ))}
        </div>
      )}
      {plan && !plan.groups.length && !plan.unassigned.length && (
        <p role="status">{t("poPlanNothing")}</p>
      )}
      {plan?.groups.map((g) => (
        <section className="panel" key={g.supplier} aria-label={g.supplierName}>
          <div className="panel-heading">
            <h3>{g.supplierName}</h3>
            <span>
              {g.lines.length} · {t("poGroupLead")}: {g.leadDays || "—"} ·{" "}
              {t("poPlanTotal")}: <strong>{money(totalOf(g))}</strong>
            </span>
          </div>
          {g.belowMinOrder && (
            <p className="notice">
              {t("poBelowMin").replace("{n}", money(g.minOrder))}
            </p>
          )}
          <Table headers={headers} rows={g.lines.map(lineRow)} />
          <div className="toolbar">
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (!included(g).length) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="Purchasing.012"
              className="primary"
              disabled={busy || !included(g).length}
              onClick={() => void create(g).catch(fail)}
            >
              {t("poCreateDraft")}
            </HelpButton>
          </div>
        </section>
      ))}
      {plan && plan.groups.length > 1 && (
        <div className="toolbar">
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="Purchasing.013"
            disabled={busy}
            onClick={() =>
              void (async () => {
                for (const g of plan.groups) await create(g);
              })().catch(fail)
            }
          >
            {t("poCreateAll")}
          </HelpButton>
        </div>
      )}
      {!!plan?.unassigned.length && (
        <section className="panel">
          <h3>{t("poUnassigned")}</h3>
          <p className="footnote">{t("poUnassignedHint")}</p>
          <Table headers={headers} rows={plan.unassigned.map(lineRow)} />
        </section>
      )}
    </>
  );
}

function CompareTab() {
  const { t, money, quantity } = useUI();
  const [search, setSearch] = useState("");
  const { page, max } = HISTORY_LIST.priceCompare;
  const [limit, setLimit] = useState<number>(page);
  const query = useQueryState<PriceCompareRow[]>("priceCompare", { search: search.trim(), limit });
  const rows = query.data ?? [];
  return (
    <section className="panel no-padding">
      <div className="pad">
        <p className="footnote">{t("poCmpHint")}</p>
        <GuidedInput data-help-id="Purchasing.014"
          type="search"
          aria-label={t("poCmpSearch")}
          placeholder={t("poCmpSearch")}
          value={search}
          maxLength={300}
          onChange={(e) => {
            setSearch(e.target.value);
            setLimit(page);
          }}
        />
        <QueryStatus query={query} />
      </div>
      {query.data && !rows.length && (
        <p className="pad">{t("poCmpNone")}</p>
      )}
      {rows.length > 0 && (
        <Table
          variableRowHeight
          headers={[
            t("sku"),
            t("name"),
            t("poCmpOffers"),
            t("poCmpBest"),
            t("poCmpSpread"),
          ]}
          rows={rows.map((r) => [
            <code key="s">{r.sku}</code>,
            r.name,
            <ul key="o" className="offers">
              {r.offers.map((o) => (
                <li key={o.supplier}>
                  {o.supplierName}: {money(o.price)}
                  {o.supplier === r.bestSupplier && r.offers.length > 1 && (
                    <span className="badge green">{t("poCmpBest")}</span>
                  )}
                </li>
              ))}
            </ul>,
            r.bestPrice === null ? "—" : money(r.bestPrice),
            r.spreadPercent
              ? `${quantity(Math.round(r.spreadPercent * 1000))}%`
              : "—",
          ])}
        />
      )}
      <MoreRows
        shown={rows.length}
        limit={limit}
        max={max}
        onMore={() => setLimit((n) => Math.min(n + page, max))}
        messages={{ more: "poCmpMore", max: "poCmpMax" }}
      />
    </section>
  );
}
