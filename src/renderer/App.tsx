import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";
import { LicensePanel, LicenseSummary, saveAccessDraft } from "./License";
import { FileCheckButton } from "./FileCheck";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  lazy,
  Suspense,
  type ReactNode,
} from "react";
import { prepareTradingLeave } from "./trade-lifecycle";
import {
  LayoutDashboard,
  Package,
  Warehouse,
  ShoppingBag,
  Store as StoreIcon,
  Truck,
  FileSpreadsheet,
  ChartNoAxesCombined,
  Files,
  History,
  Sparkles,
  Settings,
  Search,
  Bell,
  Sun,
  Moon,
  ChevronRight,
  ArrowUpRight,
  ArrowLeftRight,
  Route,
  ClipboardList,
  Tags,
  FileText,
  Workflow,
  Plug,
  Lock,
  BookOpen,
} from "lucide-react";
import type {
  Action,
  Snapshot,
  Product,
  Store,
  Supplier,
  Line,
} from "../shared/contracts";
import type { AutomationStatus } from "../shared/workflow";
import type { SessionInfo } from "../shared/auth";
import { can, sectionCapability } from "../shared/permissions";
import { dictionaries, intlLocale, type Key, type Lang } from "./i18n";
import { Context, Field, Modal, Table, errorText, setErrorLanguage } from "./ui";
import { ProductForm, EntityForm, DocumentForm, ReturnForm } from "./Forms";
import { Dashboard } from "./Dashboard";
import { ProductStoryModal, QualityPanel } from "./Insights";
import { ExcelPage } from "./Excel";
import { TransferPage } from "./Transfer";
import { PurchasingPage } from "./Purchasing";
import { PricelistsPage } from "./Pricelists";
import { QuickStart } from "./QuickStart";
import { ErrorAdvice, HelpProvider, HelpSettings, HelpWelcome } from "./guidance";
import { helpLabels } from "./guidance-data";
import { LoginScreen, UsersPanel, useIdleLock } from "./Auth";
import { MovementsPanel, ReservationsPanel, ReserveForm } from "./Stock";
import { BulkTransferForm } from "./BulkTransfer";
import { SmartMovePage } from "./SmartMove";
import { StoreCompareTable } from "./StoreCompare";
import { LotsPanel } from "./Lots";
import { SystemPanel } from "./SystemPanel";
import { BackupCenter } from "./BackupCenter";
import { quietActions } from "../shared/quiet";
import {
  BALANCE_ROWS_LIMIT,
  LIST_LIMIT_MAX,
  LIST_PAGE,
  TRANSIT_LIST_LIMIT,
} from "../shared/limits";
import { scaled } from "../core/numbers";

const AnalyticsPage = lazy(() => import("./Analytics").then(module => ({ default: module.AnalyticsPage })));
const AssistantPage = lazy(() => import("./Assistant").then(module => ({ default: module.AssistantPage })));
const AutomationPage = lazy(() => import("./Automation").then(module => ({ default: module.AutomationPage })));
const DocumentsPage = lazy(() => import("./Documents").then(module => ({ default: module.DocumentsPage })));
const HelpPage = lazy(() => import("./Help").then(module => ({ default: module.HelpPage })));
const IntegrationsPage = lazy(() => import("./Integrations").then(module => ({ default: module.IntegrationsPage })));

const nav = [
  ["home", LayoutDashboard],
  ["products", Package],
  ["stock", Warehouse],
  ["sales", ShoppingBag],
  ["stores", StoreIcon],
  ["suppliers", Truck],
  ["purchasing", ClipboardList],
  ["pricelists", Tags],
  ["excel", FileSpreadsheet],
  ["xfer", ArrowLeftRight],
  ["smartmove", Route],
  ["analytics", ChartNoAxesCombined],
  ["reports", Files],
  ["documents", FileText],
  ["automation", Workflow],
  ["integrations", Plug],
  ["assistant", Sparkles],
  ["history", History],
  ["settings", Settings],
  ["help", BookOpen],
] as const;
/**
 * Группа меню каждого раздела: подпись группы стоит перед её первым видимым разделом. Порядок первых девяти разделов
 * не менять: Ctrl+1…Ctrl+9 открывают разделы по номеру.
 */
const navGroup: Record<(typeof nav)[number][0], Key> = {
  home: "gdG_overview",
  products: "gdG_stock",
  stock: "gdG_stock",
  sales: "gdG_stock",
  stores: "gdG_stock",
  suppliers: "gdG_stock",
  purchasing: "gdG_buy",
  pricelists: "gdG_buy",
  excel: "gdG_data",
  xfer: "gdG_data",
  smartmove: "gdG_data",
  analytics: "gdG_insight",
  reports: "gdG_insight",
  documents: "gdG_insight",
  automation: "gdG_auto",
  integrations: "gdG_auto",
  assistant: "gdG_auto",
  history: "gdG_system",
  settings: "gdG_system",
  help: "gdG_system",
};
/**
 * Ctrl+<буква> независимо от раскладки: на русской и украинской раскладке клавиша F выдаёт «а», поэтому при
 * нелатинском символе берётся положение клавиши (event.code), а на латинских раскладках — сам символ.
 */
function shortcut(event: KeyboardEvent, letter: "f" | "r") {
  if (!event.ctrlKey && !event.metaKey) return false;
  const pressed = /^[a-z]$/i.test(event.key)
    ? event.key.toLowerCase()
    : event.code.replace(/^Key/, "").toLowerCase();
  return pressed === letter;
}
/**
 * Ctrl+1…Ctrl+9 — раздел меню с этим номером (по видимому порядку). Цифра берётся по положению клавиши (event.code):
 * на любой раскладке и с цифровой клавиатуры; с Shift или Alt сочетание не срабатывает.
 */
function sectionNumber(event: KeyboardEvent): number | null {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return null;
  const m = /^(?:Digit|Numpad)([1-9])$/.exec(event.code);
  return m ? Number(m[1]) : null;
}
export function App() {
  const [progress, setProgress] = useState<{
    phase: string;
    completed: number;
    total: number;
  } | null>(null);
  useEffect(() => window.storeflow.onProgress(setProgress), []);
  const [data, setData] = useState<Snapshot | null>(null);
  const [section, setSection] = useState<Key>("home");
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [section]);
  const [store, setStore] = useState("");
  const [lowStock, setLowStock] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState("name");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  // Сколько последних документов периода и записей журнала запрошено у ядра («Показать ещё» увеличивает).
  const [documentLimit, setDocumentLimit] = useState(LIST_PAGE);
  const [auditLimit, setAuditLimit] = useState(LIST_PAGE);
  const [selectedPeriod, setSelectedPeriod] = useState<string | number | null>("all");
  const [sessionError, setSessionError] = useState("");
  const [sessionRetry, setSessionRetry] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<ReactNode | null>(null);
  // Язык и тема запоминаются в браузере окна, чтобы экран входа (данных ещё нет) выглядел как программа.
  const remembered = (key: string) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  };
  const [lang, setLang] = useState<Lang>(() => {
    const v = remembered("storeflow.lang");
    return v === "uk" || v === "en" ? v : "ru";
  });
  const [theme, setTheme] = useState(() =>
    remembered("storeflow.theme") === "dark" ? "dark" : "light",
  );
  // Вход: пока защита не включена, окно работает как раньше; иначе до входа данные не запрашиваются.
  const [session, setSession] = useState<SessionInfo & { ready: boolean }>({
    ready: false,
    protected: false,
    user: null,
  });
  useEffect(() => {
    setSessionError("");
    void window.storeflow
      .call<SessionInfo>("session", {})
      .then((s) => setSession({ ready: true, ...s }))
      .catch(e => setSessionError(errorText(e)));
  }, [sessionRetry]);
  const locked = session.ready && session.protected && !session.user;
  const [selected, setSelected] = useState<string[]>([]);
  const [notification, setNotification] = useState(false);
  const [confirmation, setConfirmation] = useState<{
    message: string;
    resolve: (v: boolean) => void;
  } | null>(null);
  const t = useCallback((k: Key) => dictionaries[lang][k], [lang]);
  const currency = data?.settings.currency ?? "UAH";
  const money = (v: number) =>
    new Intl.NumberFormat(intlLocale[lang], {
      style: "currency",
      currency,
    }).format(v / 100);
  const quantity = (v: number) =>
    new Intl.NumberFormat(intlLocale[lang], {
      maximumFractionDigits: 3,
    }).format(v / 1000);
  const period = {
    store: store || undefined,
    from: from ? new Date(from + "T00:00:00").toISOString() : undefined,
    to: to ? new Date(to + "T23:59:59.999").toISOString() : undefined,
  };
  // Invalidate a reply as soon as filters/session change, including the debounce gap before the next request.
  const snapshotKey = JSON.stringify([search, page, category, sort, store, from, to, lowStock, documentLimit, auditLimit, session.ready, locked, session.user?.id]);
  const currentSnapshotKey = useRef(snapshotKey);
  currentSnapshotKey.current = snapshotKey;
  const snapshotRequest = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++snapshotRequest.current;
    const current = () => request === snapshotRequest.current && snapshotKey === currentSnapshotKey.current;
    try {
      const result = await window.storeflow.call<Snapshot>("snapshot", {
        search,
        page,
        category,
        sort,
        store: store || undefined,
        lowStock,
        from: from ? new Date(from + "T00:00:00").toISOString() : undefined,
        to: to ? new Date(to + "T23:59:59.999").toISOString() : undefined,
        documentLimit,
        auditLimit,
      });
      if (!current()) return;
      setData(result);
      setLang(
        result.settings.language === "uk" || result.settings.language === "en"
          ? result.settings.language
          : "ru",
      );
      setTheme(result.settings.theme ?? "light");
    } catch (e) {
      if (current()) throw e;
    }
  }, [search, page, category, sort, store, from, to, lowStock, documentLimit, auditLimit, snapshotKey]);
  // Новый период или точка — список документов снова начинается с последних 200.
  useEffect(() => setDocumentLimit(LIST_PAGE), [store, from, to]);
  // Обработчики кнопок держат «старую» версию refresh (до setCategory("") и т. п.). После действия
  // обновление данных должно использовать актуальные фильтры, иначе устаревший снимок
  // перезапишет правильный (гонка при переключении демо).
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const refreshLatest = useCallback(() => refreshRef.current(), []);
  useEffect(() => {
    if (!session.ready || locked) return;
    let valid = true;
    const timer = setTimeout(() => {
      if (valid) void refresh().catch((e) => setError(errorText(e)));
    }, 150);
    return () => {
      valid = false;
      clearTimeout(timer);
    };
  }, [refresh, session.ready, locked, session.user?.id]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = lang;
    setErrorLanguage(lang);
    try {
      localStorage.setItem("storeflow.theme", theme);
      localStorage.setItem("storeflow.lang", lang);
    } catch {
      /* без запоминания экран входа просто откроется на русском */
    }
  }, [theme, lang]);
  const lock = () => {
    void window.storeflow.call("logout", {}).catch(() => undefined);
    setData(null);
    setSession({ ready: true, protected: true, user: null });
  };
  useIdleLock(session.protected && session.user !== null, 15, lock);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 4500);
    return () => clearTimeout(timer);
  }, [notice]);
  // Автоматизация работает в фоне (worker): окно узнаёт о её событиях и обновляет значок и списки.
  const [automationTick, setAutomationTick] = useState(0);
  const [automation, setAutomation] = useState<AutomationStatus | null>(null);
  const automationChanged = useCallback(
    () => setAutomationTick((n) => n + 1),
    [],
  );
  useEffect(
    () =>
      window.storeflow.onEvent((event) => {
        automationChanged();
        if (event.type === "notify") setNotice(event.title);
      }),
    [automationChanged],
  );
  const demo = data?.demo;
  useEffect(() => {
    if (locked || !session.ready) return;
    let live = true;
    void window.storeflow
      .call<AutomationStatus>("automationStatus", {})
      .then((status) => live && setAutomation(status))
      .catch(e => { if (live && !locked && session.ready) setError(errorText(e)); });
    return () => {
      live = false;
    };
  }, [automationTick, demo, locked, session.ready]);
  // Фоновые запросы аналитики идут параллельно с действиями пользователя: «занято» держим счётчиком,
  // а ход длительной операции (импорт) не сбрасываем из-за чужого быстрого запроса.
  const pending = useRef(0);
  const act = async <T,>(action: Action, input: unknown = {}): Promise<T> => {
    pending.current++;
    setBusy(true);
    if (!quietActions.has(action)) setProgress(null);
    setError("");
    try {
      const value = await window.storeflow.call<T>(action, input);
      if (!quietActions.has(action)) {
        await refreshLatest();
        if (value !== null) setNotice(t("success"));
      }
      return value;
    } catch (e) {
      setError(errorText(e));
      throw e;
    } finally {
      pending.current--;
      if (!pending.current) {
        setBusy(false);
        setProgress(null);
      }
    }
  };
  const confirm = (message: string) =>
    new Promise<boolean>((resolve) => setConfirmation({ message, resolve }));
  const close = () => setModal(null);
  async function changeSettings(patch: Record<string, string>) {
    await act("settings", {
      language: lang,
      theme,
      currency,
      autoBackup: data?.settings.autoBackup ?? "off",
      csvDelimiter: data?.settings.csvDelimiter,
      csvEncoding: data?.settings.csvEncoding,
      csvDecimal: data?.settings.csvDecimal,
      ...patch,
    });
  }
  const safe = (fn: () => Promise<unknown>) => {
    void fn().catch((e) =>
      setError(errorText(e)),
    );
  };
  /** Переход в раздел из меню, колокольчика и шагов помощника. */
  const openSection = (key: Key, showLowStock = false) => {
    safe(async()=>{
      if(key!==section && !(await prepareTradingLeave("navigate"))) return;
      setSection(key);setPage(0);setSelected([]);setNotification(false);
      setLowStock(showLowStock);
      if (showLowStock) setSearch("");
      await refresh();
    });
  };
  useEffect(()=>window.storeflow.onPrepareClose(async()=>await saveAccessDraft() && prepareTradingLeave("quit")),[]);
  // Последняя версия openSection: обработчик клавиш живёт дольше одного рендера (иначе он обновлял бы данные со старыми фильтрами).
  const openSectionRef = useRef(openSection);
  openSectionRef.current = openSection;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Удержание клавиши (event.repeat) и ввод через IME не должны повторять обновление данных.
      if (event.repeat || event.isComposing) return;
      if (locked || !session.ready || modal || confirmation || event.altKey) return;
      if (shortcut(event, "f")) {
        // Страница со своим поиском («Справка») отмечает его data-page-search: Ctrl+F ведёт туда, а не в общее поле.
        const search =
          document.querySelector<HTMLInputElement>('input[data-page-search="true"]') ??
          document.querySelector<HTMLInputElement>('input[type="search"]');
        if (search) { event.preventDefault(); search.focus(); search.select(); }
      }
      // F5 — как Ctrl+R: перечитать данные (меню приложения отключено, поэтому перезагрузки окна по F5 нет)
      if (shortcut(event, "r") || (event.key === "F5" && !event.ctrlKey && !event.metaKey && !event.shiftKey)) {
        event.preventDefault();
        void refreshLatest().catch(e => setError(errorText(e)));
      }
      const number = sectionNumber(event);
      if (number !== null) {
        // тот же отбор разделов по правам роли, что и у меню
        const keys = nav
          .map(([key]) => key)
          .filter((key) => !session.protected || (session.user !== null && can(session.user.role, sectionCapability[key] ?? "admin")));
        const target = keys[number - 1];
        if (target) {
          event.preventDefault();
          openSectionRef.current(target);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [locked, session.ready, session.protected, session.user, modal, confirmation, refreshLatest]);
  function preset(n: number | "month" | "today" | "yesterday" | "all") {
    setSelectedPeriod(n);
    if (n === "all") {
      setFrom("");
      setTo("");
      return;
    }
    const now = new Date();
    if (n === "yesterday") now.setDate(now.getDate() - 1);
    const start = new Date(now);
    if (typeof n === "number") start.setDate(start.getDate() - n + 1);
    if (n === "month") start.setDate(1);
    const local = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    setFrom(local(start));
    setTo(local(now));
  }
  if (!session.ready)
    return (
      <div className="boot">
        <h1>StoreFlow</h1>
        <p role={sessionError ? "alert" : "status"}>{sessionError || t("loading")}</p>
        {sessionError && <button data-help-id="App.001" onClick={() => setSessionRetry(n => n + 1)}>{t("retryLoad")}</button>}
      </div>
    );
  if (locked)
    return (
      <HelpProvider lang={lang} section="login" allowed={[]} navigate={() => {}}>
      <LoginScreen
        t={t}
        brandName="StoreFlow"
        onSignedIn={(user) =>
          setSession({ ready: true, protected: true, user })
        }
      />
      </HelpProvider>
    );
  if (!data)
    return (
      <div className="boot">
        <h1>StoreFlow</h1>
        <p>{error || t("loading")}</p>
      </div>
    );
  const documents = data.documents.filter((d) =>
    section === "sales" ? d.kind === "sale" || d.kind === "return" : true,
  );
  /**
   * Подпись под списком, обрезанным пределом выдачи: сколько показано из скольких, «Показать ещё» и предел, выше
   * которого окно не показывает. Без неё обрезанный список выглядел полным: старые продажи и возвраты были недоступны.
   */
  const moreFooter = (
    total: number,
    shown: number,
    limit: number,
    more: () => void,
  ) =>
    total > shown ? (
      <div className="pagination">
        <span role="status">
          {t("listShown")
            .replace("{shown}", String(shown))
            .replace("{total}", String(total))}
        </span>
        <HelpButton data-help-disabled-reason={(limit >= LIST_LIMIT_MAX) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="App.002" disabled={limit >= LIST_LIMIT_MAX} onClick={more}>
          {t("stMore")}
        </HelpButton>
        {limit >= LIST_LIMIT_MAX && (
          <span className="footnote" role="status">
            {t("listMax").replace("{n}", String(LIST_LIMIT_MAX))}
          </span>
        )}
      </div>
    ) : null;
  // Разделы меню по правам роли; без защиты видны все.
  const visibleNav = nav.filter(
    ([key]) =>
      !session.protected ||
      (session.user !== null &&
        can(session.user.role, sectionCapability[key] ?? "admin")),
  );
  // Видимые разделы по группам меню (у роли без прав на всю группу её подписи нет).
  const navGroups: { label: Key; items: (typeof nav)[number][] }[] = [];
  for (const item of visibleNav) {
    const label = navGroup[item[0]];
    const last = navGroups.at(-1);
    if (last && last.label === label) last.items.push(item);
    else navGroups.push({ label, items: [item] });
  }
  // Подтверждения и непрочитанные уведомления — то, что требует внимания пользователя.
  const attention = (automation?.pending ?? 0) + (automation?.unread ?? 0);
  const editProduct = (product?: Product) =>
    setModal(<ProductForm product={product} close={close} />);
  const editEntity = (kind: "store" | "supplier", entity?: Store | Supplier) =>
    setModal(<EntityForm kind={kind} entity={entity} close={close} />);
  const exportReport = (report: string) =>
    safe(() => act("export", { report, ...period }));
  const printReport = (report: string) =>
    safe(() =>
      act("docPdf", { source: { kind: "report", report, ...period }, lang }),
    );
  const loadingBalances = lowStock !== !!data.lowStock || (lowStock && data.lowStockStore !== (store || null));
  let content: ReactNode;
  switch (section) {
    case "home":
      content = (
        <>
          <QuickStart />
          <Dashboard onLowStock={() => openSection("stock", true)} />
        </>
      );
      break;
    case "analytics":
      content = <AnalyticsPage key={String(data.demo)} />;
      break;
    case "documents":
      content = <DocumentsPage key={String(data.demo)} />;
      break;
    case "automation":
      content = <AutomationPage key={String(data.demo)} />;
      break;
    case "integrations":
      content = <IntegrationsPage />;
      break;
    case "products":
      content = (
        <>
          <div className="toolbar">
            <button data-help-id="App.003" className="primary" onClick={() => editProduct()}>
              {t("newProduct")}
            </button>
            <button data-help-id="App.004" onClick={() => exportReport("catalog")}>
              {t("export")}
            </button>
            <select data-help-id="App.005"
              aria-label={t("category")}
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setPage(0);
              }}
            >
              <option value="">{t("allCategories")}</option>
              {data.categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <select data-help-id="App.006"
              aria-label={t("select")}
              value={sort}
              onChange={(e) => setSort(e.target.value)}
            >
              {(["name", "price", "sku"] as const).map((k) => (
                <option key={k} value={k}>
                  {t(k)}
                </option>
              ))}
            </select>
            <HelpButton data-help-disabled-reason={!selected.length ? t("bulkPriceSelectFirst") : busy ? t("bulkPriceBusy") : ""} data-help-id="App.007"
              disabled={!selected.length || busy}
              onClick={() =>
                setModal(
                  <PriceForm
                    ids={selected}
                    close={() => {
                      setSelected([]);
                      close();
                    }}
                  />,
                )
              }
            >
              {t("bulkPrice")} ({selected.length})
            </HelpButton>
          </div>
          <section className="panel no-padding">
            <Table
              headers={[
                t("select"),
                t("sku"),
                t("name"),
                t("category"),
                t("price"),
                t("cost"),
                t("status"),
                t("actions"),
              ]}
              rows={data.products.map((p) => [
                <GuidedInput data-help-id="App.008"
                  type="checkbox"
                  aria-label={p.sku}
                  checked={selected.includes(p.id)}
                  onChange={(e) =>
                    setSelected((s) =>
                      e.target.checked
                        ? [...s, p.id]
                        : s.filter((id) => id !== p.id),
                    )
                  }
                />,
                <code>{p.sku}</code>,
                <strong>{p.name}</strong>,
                p.category,
                money(p.price),
                money(p.cost),
                <span data-help-status={p.active ? "active" : "archived"} data-help-status-topic="catalog" tabIndex={0} className={"badge " + (p.active ? "green" : "")}>
                  {t(p.active ? "active" : "archived")}
                </span>,
                <div className="row-actions">
                  <button data-help-id="App.009" onClick={() => editProduct(p)}>{t("edit")}</button>
                  <button data-help-topic="story" onClick={()=>setModal(<ProductStoryModal product={p.id} close={close}/>)}>{t("insHistory")}</button>
                  <HelpButton data-help-disabled-reason={(!p.active) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : (busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="App.010"
                    disabled={!p.active || busy}
                    onClick={() =>
                      safe(async () => {
                        if (await confirm(t("confirmArchive")))
                          await act("productSave", { ...p, active: false });
                      })
                    }
                  >
                    {t("archive")}
                  </HelpButton>
                </div>,
              ])}
            />
          </section>
          <div className="pagination">
            <span>
              {data.productCount} · {t("page")} {page + 1}
            </span>
            <HelpButton data-help-disabled-reason={(!page) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="App.011" disabled={!page} onClick={() => setPage((p) => p - 1)}>
              {t("previous")}
            </HelpButton>
            <HelpButton data-help-disabled-reason={((page + 1) * 100 >= data.productCount) ? "Достигнута граница текущего списка или шага." : ""} data-help-id="App.012"
              disabled={(page + 1) * 100 >= data.productCount}
              onClick={() => setPage((p) => p + 1)}
            >
              {t("next")}
            </HelpButton>
          </div>
        </>
      );
      break;
    case "stores":
    case "suppliers": {
      const kind = section === "stores" ? "store" : "supplier";
      const entities = section === "stores" ? data.stores : data.suppliers;
      content = (
        <>
          {section === "stores" && <StoreCompareTable />}
          <div className="toolbar">
            <button data-help-id="App.013" className="primary" onClick={() => editEntity(kind)}>
              {t(kind === "store" ? "newStore" : "newSupplier")}
            </button>
          </div>
          <div className="entity-grid">
            {entities.map((e) => (
              <article className="panel entity" key={e.id}>
                <span className="entity-icon">{e.name[0]}</span>
                <h2>{e.name}</h2>
                {"kind" in e && e.kind === "warehouse" && (
                  <span className="badge">{t("stKindWarehouse")}</span>
                )}
                {!e.active && <span data-help-status="archived" data-help-status-topic="catalog" tabIndex={0} className="badge">{t("archived")}</span>}
                {"address" in e && <p>{String(e.address || "—")}</p>}
                <p>{e.contact || "—"}</p>
                {"phone" in e && (e.phone || e.email) && (
                  <p>{[e.phone, e.email].filter(Boolean).join(" · ")}</p>
                )}
                <button data-help-id="App.014" onClick={() => editEntity(kind, e)}>
                  {t("edit")} <ChevronRight size={14} />
                </button>
              </article>
            ))}
          </div>
          {!entities.length && (
            <div className="empty">
              <h3>{t("empty")}</h3>
              <p>{t("emptyHint")}</p>
            </div>
          )}
        </>
      );
      break;
    }
    case "stock":
      content = (
        <>
          <div className="toolbar">
            <button data-help-id="App.015"
              className="primary"
              onClick={() =>
                setModal(
                  <DocumentForm sale={false} store={store} close={close} />,
                )
              }
            >
              {t("stockOperation")}
            </button>
            <button data-help-id="App.016" onClick={() => exportReport(lowStock ? "low" : "stock")}>{t("export")}</button>
            <label className="inline-check">
              <GuidedInput data-help-topic="minimum" type="checkbox" checked={lowStock}
                onChange={(e) => setLowStock(e.target.checked)} />
              {t("stOnlyLowStock")}
            </label>
            {(!session.protected || (session.user && can(session.user.role,"stock"))) && <button data-help-id="App.017" onClick={()=>setModal(<BulkTransferForm store={store} close={close}/>)}>{t("btTitle")}</button>}
          </div>
          {loadingBalances ? <p role="status">{t("loading")}</p> : <section className="panel no-padding">
            <Table
              headers={[
                t("store"),
                t("sku"),
                t("name"),
                t("quantity"),
                t("stReserved"),
                t("stAvailable"),
                t("stIncoming"),
                t("value"),
                t("status"),
                t("actions"),
              ]}
              rows={data.balances.map((b) => [
                b.storeName,
                b.sku,
                b.name,
                quantity(b.qty) + " " + t(b.unit as Key),
                b.reserved ? quantity(b.reserved) : "—",
                <strong key="a">{quantity(b.available)}</strong>,
                b.incoming ? quantity(b.incoming) : "—",
                money(b.value),
                b.qty <= b.minimum ? (
                  <span data-help-status="low" data-help-status-topic="minimum" tabIndex={0} className="badge amber">{t("low")}</span>
                ) : (
                  "—"
                ),
                <div className="row-actions"><button data-help-topic="story" onClick={()=>setModal(<ProductStoryModal product={b.product} store={b.store} close={close}/>)}>{t("insHistory")}</button><HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : (b.available <= 0) ? "Доступного количества для нового резерва нет. Проверьте физический запас и действующие резервы." : ""} data-help-id="App.018"
                  key="r"
                  disabled={busy || b.available <= 0}
                  onClick={() =>
                    setModal(<ReserveForm balance={b} close={close} />)
                  }
                >
                  {t("stReserve")}
                </HelpButton></div>,
              ])}
            />
          </section>}
          {!loadingBalances && data.balances.length >= BALANCE_ROWS_LIMIT && (
            <p className="footnote" role="status">
              {t("stockTruncated").replace("{n}", String(BALANCE_ROWS_LIMIT))}
            </p>
          )}
          <section className="panel">
            <h2>{t("transfers")}</h2>
            <Table
              headers={[
                t("date"),
                t("store"),
                t("target"),
                t("status"),
                t("actions"),
              ]}
              rows={data.documents
                .filter((d) => d.kind === "transfer")
                .map((d) => [
                  new Date(d.created).toLocaleString(),
                  data.stores.find((s) => s.id === d.store)?.name,
                  data.stores.find((s) => s.id === d.target)?.name,
                  t(d.status as Key),
                  d.status === "transit" ? (
                    <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="App.019"
                      disabled={busy}
                      onClick={() =>
                        safe(async () => {
                          if (await confirm(t("receive")))
                            await act("receiveTransfer", { id: d.id });
                        })
                      }
                    >
                      {t("receive")}
                    </HelpButton>
                  ) : (
                    "—"
                  ),
                ])}
            />
            {data.transitTotal > TRANSIT_LIST_LIMIT && (
              <p className="footnote" role="status">
                {t("transitTruncated")
                  .replace("{n}", String(TRANSIT_LIST_LIMIT))
                  .replace("{total}", String(data.transitTotal))}
              </p>
            )}
          </section>
          <ReservationsPanel />
          <LotsPanel />
          <MovementsPanel />
        </>
      );
      break;
    case "sales":
      content = (
        <>
          <div className="toolbar">
            <button data-help-id="App.020"
              className="primary"
              onClick={() =>
                setModal(<DocumentForm sale store={store} close={close} />)
              }
            >
              {t("newSale")}
            </button>
            <button data-help-id="App.021" onClick={() => exportReport("sales")}>{t("export")}</button>
          </div>
          <section className="panel no-padding">
            <Table
              headers={[
                t("date"),
                t("operation"),
                t("store"),
                t("total"),
                t("discount"),
                t("actions"),
              ]}
              rows={documents.map((d) => [
                new Date(d.created).toLocaleString(),
                <>
                  <span className="badge">{t(d.kind as Key)}</span>{" "}
                  <code>{d.id.slice(0, 8)}</code>
                </>,
                data.stores.find((s) => s.id === d.store)?.name,
                money(d.total),
                money(d.discount),
                d.kind === "sale" ? (
                  <button data-help-id="App.022"
                    onClick={() =>
                      safe(async () => {
                        const lines = await act<Line[]>("lines", { id: d.id });
                        setModal(
                          <ReturnForm doc={d} lines={lines} close={close} />,
                        );
                      })
                    }
                  >
                    {t("returnItems")}
                  </button>
                ) : (
                  "—"
                ),
              ])}
            />
            {moreFooter(data.salesTotal, documents.length, documentLimit, () =>
              setDocumentLimit((n) => Math.min(n + LIST_PAGE, LIST_LIMIT_MAX)),
            )}
          </section>
        </>
      );
      break;
    case "excel":
      content = <ExcelPage key={store + data.demo} store={store} />;
      break;
    case "pricelists":
      content = <PricelistsPage key={String(data.demo)} />;
      break;
    case "purchasing":
      content = <PurchasingPage key={String(data.demo)} />;
      break;
    case "xfer":
      content = <TransferPage key={String(data.demo)} />;
      break;
    case "smartmove":
      content = <SmartMovePage key={String(data.demo)} />;
      break;
    case "reports":
      content = (
        <div className="report-grid">
          {(
            [
              "sales",
              "stores",
              "categories",
              "profit",
              "stock",
              "movements",
              "returns",
              "low",
              "unsold",
              "prices",
              "receipts",
              "transfers",
              "adjustments",
              "catalog",
              "availability",
              "reservations",
            ] as const
          ).map((k) => (
            <div className="report-item" key={k}>
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-key={k} data-help-id="App.023"
                className="panel report-card"
                onClick={() => exportReport(k)}
                disabled={busy}
              >
                <FileSpreadsheet size={24} />
                <strong>{t(k)}</strong>
                <span>
                  {t("export")} <ArrowUpRight size={15} />
                </span>
              </HelpButton>
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-key={k} data-help-id="App.024"
                className="report-pdf"
                aria-label={`${t("docPdf")}: ${t(k)}`}
                onClick={() => printReport(k)}
                disabled={busy}
              >
                PDF
              </HelpButton>
            </div>
          ))}
        </div>
      );
      break;
    case "history":
      content = (
        <section className="panel no-padding">
          <Table
            headers={[t("date"), t("operation"), t("name"), t("description")]}
            rows={data.audit.map((a) => [
              new Date(a.created).toLocaleString(),
              a.action,
              a.entity.slice(0, 8),
              <details>
                <summary data-help-id="App.025">{t("description")}</summary>
                <pre>{JSON.stringify(JSON.parse(a.details), null, 2)}</pre>
              </details>,
            ])}
          />
          {moreFooter(data.auditTotal, data.audit.length, auditLimit, () =>
            setAuditLimit((n) => Math.min(n + LIST_PAGE, LIST_LIMIT_MAX)),
          )}
        </section>
      );
      break;
    case "assistant":
      content = <AssistantPage />;
      break;
    case "help":
      content = <HelpPage allowed={visibleNav.map(([key]) => key)} />;
      break;
    case "settings":
      content = (
        <>
          <QualityPanel key={`${data.demo}:${session.user?.id??"local"}:${session.user?.role??"open"}`} />
          <HelpSettings />
          <LicenseSummary />
          <section className="panel settings-panel">
            <h2>{t("settings")}</h2>
            <div className="form-grid">
              <Field label={t("language")}>
                <select data-help-id="App.026"
                  value={lang}
                  onChange={(e) =>
                    safe(() => changeSettings({ language: e.target.value }))
                  }
                >
                  <option value="ru">Русский</option>
                  <option value="uk">Українська</option>
                  <option value="en">English</option>
                </select>
              </Field>
              <Field label={t("theme")}>
                <select data-help-id="App.027"
                  value={theme}
                  onChange={(e) =>
                    safe(() => changeSettings({ theme: e.target.value }))
                  }
                >
                  <option value="light">{t("light")}</option>
                  <option value="dark">{t("dark")}</option>
                </select>
              </Field>
              <Field label={t("currency")}>
                <select data-help-id="App.028"
                  value={currency}
                  onChange={(e) =>
                    safe(() => changeSettings({ currency: e.target.value }))
                  }
                >
                  {["UAH", "RUB", "EUR", "USD"].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              <Field label={t("autoBackup")}>
                <select data-help-id="App.029"
                  value={data.settings.autoBackup ?? "off"}
                  onChange={(e) =>
                    safe(() => changeSettings({ autoBackup: e.target.value }))
                  }
                >
                  <option value="off">{t("off")}</option>
                  <option value="daily">{t("daily")}</option>
                </select>
              </Field>
              <Field label={t("csvDelimiterSetting")}>
                <select data-help-id="App.030"
                  value={data.settings.csvDelimiter ?? ";"}
                  onChange={(e) =>
                    safe(() => changeSettings({ csvDelimiter: e.target.value }))
                  }
                >
                  <option value=";">{t("semicolon")}</option>
                  <option value=",">{t("comma")}</option>
                  <option value={"\t"}>{t("tabChar")}</option>
                  <option value="|">{t("pipe")}</option>
                </select>
              </Field>
              <Field label={t("csvEncodingSetting")}>
                <select data-help-id="App.031"
                  value={data.settings.csvEncoding ?? "utf-8-bom"}
                  onChange={(e) =>
                    safe(() => changeSettings({ csvEncoding: e.target.value }))
                  }
                >
                  <option value="utf-8-bom">{t("utf8bom")}</option>
                  <option value="utf-8">{t("utf8")}</option>
                  <option value="windows-1251">{t("cp1251")}</option>
                </select>
              </Field>
              <Field label={t("csvDecimalSetting")}>
                <select data-help-id="App.032"
                  value={data.settings.csvDecimal ?? "auto"}
                  onChange={(e) =>
                    safe(() => changeSettings({ csvDecimal: e.target.value }))
                  }
                >
                  <option value="auto">{t("decimalAuto")}</option>
                  <option value="comma">{t("comma")}</option>
                  <option value="dot">{t("decimalDot")}</option>
                </select>
              </Field>
            </div>
            <p className="footnote">{t("hotkeysHint")}</p>
          </section>
          <BackupCenter>
            <h3>Отдельная копия SQLite</h3>
            <p>{t("backupInfo")}</p>
            <p>
              {t("lastBackup")}:{" "}
              {data.settings.lastBackup
                ? new Date(data.settings.lastBackup).toLocaleString()
                : "—"}
            </p>
            <div className="toolbar">
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="App.033"
                className="primary"
                disabled={busy}
                onClick={() => safe(() => act("backup"))}
              >
                {t("backup")}
              </HelpButton>
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="App.034"
                disabled={busy}
                onClick={() => safe(() => act("restore"))}
              >
                {t("restore")}
              </HelpButton>
              <button data-help-id="App.035"
                onClick={() =>
                  safe(async () => {
                    const copies = await act<string[]>("backups");
                    setModal(
                      <Modal title={t("backups")} close={close}>
                        <ul>
                          {copies.map((c) => (
                            <li key={c}>{c}</li>
                          ))}
                        </ul>
                      </Modal>,
                    );
                  })
                }
              >
                {t("backups")}
              </button>
            </div>
          </BackupCenter>
          <section className="panel">
            <h2>{t("demo")}</h2>
            <p>{t("demoHint")}</p>
            <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="App.036"
              disabled={busy}
              onClick={() =>
                safe(async () => {
                  if(!(await prepareTradingLeave("navigate"))) return;
                  setStore("");
                  setSearch("");
                  setPage(0);
                  setCategory("");
                  setSelected([]);
                  await act("demo", { enabled: !data.demo });
                })
              }
            >
              {t(data.demo ? "exitDemo" : "startDemo")}
            </HelpButton>
            {data.demo && (
              <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="App.037"
                disabled={busy}
                onClick={() =>
                  safe(async () => {
                    if (await confirm(t("resetDemoConfirm"))) {
                      setStore("");
                      setSearch("");
                      setPage(0);
                      setCategory("");
                      setSelected([]);
                      await act("demoReset");
                    }
                  })
                }
              >
                {t("resetDemo")}
              </HelpButton>
            )}
          </section>
          <SystemPanel />
          <UsersPanel />
          <p className="footnote">
            {data.brand.fullName} · {data.brand.version} ·{" "}
            {data.brand.developer}
          </p>
        </>
      );
      break;
    default:
      content = null;
  }
  return (
    <Context.Provider
      value={{
        data,
        t,
        money,
        quantity,
        act,
        refresh: refreshLatest,
        busy,
        confirm,
        period,
        automationTick,
        automationChanged,
        automation,
        navigate: openSection,
        session,
        sessionChanged: (info) => setSession({ ready: true, ...info }),
        lock,
        bannerError: error,
      }}
    >
      <HelpProvider lang={lang} section={section} allowed={visibleNav.map(([key]) => key)} navigate={key => openSection(key as Key)}>
      <div className="app">
        <aside className="sidebar">
          <div className="brand">
            <div className="brand-mark">{data.brand.logo}</div>
            <div>
              <strong>{data.brand.name}</strong>
              <small>Business Manager</small>
            </div>
          </div>
          <div className="workspace">
            <span className="workspace-dot" />
            <span>{t(data.demo ? "demo" : "real")}</span>
          </div>
          <nav aria-label={t("select")}>
            {navGroups.map((group) => (
              <div
                key={group.label}
                className="nav-group"
                role="group"
                aria-labelledby={`nav-group-${group.label}`}
              >
                <div className="nav-label" id={`nav-group-${group.label}`}>
                  {t(group.label)}
                </div>
                {group.items.map(([key, Icon]) => (
                  <button data-help-key={key} data-help-id="App.038" data-help-section={key}
                    key={key}
                    className={section === key ? "active" : ""}
                    onClick={() => openSection(key)}
                  >
                    <Icon size={19} />
                    <span>{t(key)}</span>
                    {key === "automation" && attention > 0 && (
                      <span className="nav-badge" aria-hidden="true">
                        {attention}
                      </span>
                    )}
                    {section === key && <span className="nav-dot" />}
                  </button>
                ))}
              </div>
            ))}
          </nav>
          <div className="sidebar-bottom">
            <span className="online-dot" />
            {t("offline")}
            <small>v{data.brand.version}</small>
          </div>
        </aside>
        <div className="shell">
          <header>
            <div className="breadcrumb">
              {data.brand.name}
              <ChevronRight size={14} />
              <b>{t(section)}</b>
            </div>
            <div className="header-controls">
              <FileCheckButton />
              <button data-help-id="App.039" type="button" className="icon-button" aria-label={helpLabels[lang].help} title={helpLabels[lang].help} onClick={() => openSection("help")}>?</button>
              <select data-help-id="App.040"
                aria-label={t("store")}
                value={store}
                onChange={(e) => {const next=e.target.value;safe(async()=>{if(next!==store && !(await prepareTradingLeave("navigate")))return;setStore(next);});}}
              >
                <option value="">{t("network")}</option>
                {data.stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.kind === "warehouse" ? ` · ${t("stKindWarehouse")}` : ""}
                  </option>
                ))}
              </select>
              <button data-help-id="App.041"
                className="icon-button"
                aria-label={t("theme")}
                onClick={() =>
                  safe(() =>
                    act("preferences", {
                      theme: theme === "light" ? "dark" : "light",
                    }),
                  )
                }
              >
                {theme === "light" ? <Moon size={19} /> : <Sun size={19} />}
              </button>
              {session.protected && session.user && (
                <>
                  <span className="user-chip">
                    {session.user.name} ·{" "}
                    {t(`auRole_${session.user.role}` as Key)}
                  </span>
                  <button data-help-id="App.042"
                    className="icon-button"
                    aria-label={t("auLock")}
                    title={t("auLock")}
                    onClick={lock}
                  >
                    <Lock size={19} />
                  </button>
                </>
              )}
              <button data-help-id="App.043"
                className="icon-button"
                aria-label={t("notifications")}
                onClick={() => setNotification((v) => !v)}
              >
                <Bell size={19} />
                {(data.metrics.low > 0 || attention > 0) && <i />}
              </button>
            </div>
          </header>
          <main>
            <LicensePanel section={section} preserve />
            <div className="page-heading">
              <div>
                <p className="eyebrow">
                  {t("network")} / {data.demo ? t("demo") : t("real")}
                </p>
                <h1>{t(section)}</h1>
                <p className="page-intro">{t(`gdIntro_${section}` as Key)}</p>
              </div>
              <div className="search-box">
                <Search size={18} />
                <GuidedInput data-help-id="App.044"
                  aria-label={t("search")}
                    type="search"
                  placeholder={t("search")}
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                />
              </div>
            </div>
            {data.demo && <div className="demo-banner">{t("demoHint")}</div>}
            {section === "home" && <HelpWelcome />}
            {notification && (
              <div className="notice">
                {data.metrics.low > 0
                  ? `${t("low")}: ${data.metrics.low} `
                  : attention === 0 && t("noNotifications")}
                {attention > 0 && (
                  <button data-help-id="App.045"
                    className="link-button"
                    onClick={() => openSection("automation")}
                  >
                    {t("automation")}: {t("wfTabApprovals")}{" "}
                    {automation?.pending ?? 0} · {t("wfTabNotices")}{" "}
                    {automation?.unread ?? 0}
                  </button>
                )}
              </div>
            )}
            {["home", "analytics", "sales", "reports", "stock"].includes(
              section,
            ) && (
              <div className="period">
                <button data-help-id="App.046" aria-pressed={selectedPeriod === "all"} onClick={() => preset("all")}>{t("allTime")}</button>
                <button data-help-id="App.047" aria-pressed={selectedPeriod === "today"} onClick={() => preset("today")}>{t("periodToday")}</button>
                <button data-help-id="App.048" aria-pressed={selectedPeriod === "yesterday"} onClick={() => preset("yesterday")}>
                  {t("yesterday")}
                </button>
                <button data-help-id="App.049" aria-pressed={selectedPeriod === 7} onClick={() => preset(7)}>{t("days7")}</button>
                <button data-help-id="App.050" aria-pressed={selectedPeriod === 30} onClick={() => preset(30)}>{t("days30")}</button>
                <button data-help-id="App.051" aria-pressed={selectedPeriod === "month"} onClick={() => preset("month")}>{t("month")}</button>
                <label>
                  {t("from")}{" "}
                  <GuidedInput data-help-id="App.052"
                    type="date"
                    value={from}
                    onChange={(e) => { setSelectedPeriod(null); setFrom(e.target.value); }}
                  />
                </label>
                <label>
                  {t("to")}{" "}
                  <GuidedInput data-help-id="App.053"
                    type="date"
                    value={to}
                    onChange={(e) => { setSelectedPeriod(null); setTo(e.target.value); }}
                  />
                </label>
              </div>
            )}
            {error && (
              <div className="error-banner" role="alert">
                <span>
                  {/* «Ошибка формулы Excel…» уже начинается с этого слова: приставка «Ошибка:» дублировала бы его */}
                  {error.toLowerCase().startsWith(t("error").toLowerCase()) ? "" : `${t("error")}: `}
                  {error}
                  <ErrorAdvice message={error} />
                </span>
                <button data-help-id="App.054" onClick={() => setError("")} aria-label={t("close")}>
                  ×
                </button>
              </div>
            )}
            {notice && (
              <div className="toast" role="status">
                ✓ {notice}
              </div>
            )}
            {busy && (
              <div className="busy" role="status">
                {t("loading")}{" "}
                {progress ? `${progress.completed} / ${progress.total}` : ""}{" "}
                <button data-help-id="App.055"
                  onClick={() => safe(() => window.storeflow.call("cancel"))}
                >
                  {t("cancel")}
                </button>
              </div>
            )}
            {/* A section change unmounts the previous page even while the next chunk is loading. */}
            <Suspense key={section} fallback={<p role="status">{t("loading")}</p>}>
              {content}
            </Suspense>
          </main>
        </div>
      </div>
      {modal}
      {confirmation && (
        <Modal
          title={t("confirm")}
          close={() => {
            confirmation.resolve(false);
            setConfirmation(null);
          }}
        >
          <p>{confirmation.message}</p>
          <div className="modal-actions">
            <button data-help-id="App.056"
              onClick={() => {
                confirmation.resolve(false);
                setConfirmation(null);
              }}
            >
              {t("cancel")}
            </button>
            <button data-help-id="App.057"
              className="primary"
              autoFocus
              onClick={() => {
                confirmation.resolve(true);
                setConfirmation(null);
              }}
            >
              {t("confirm")}
            </button>
          </div>
        </Modal>
      )}
      </HelpProvider>
    </Context.Provider>
  );
}
function PriceForm({ ids, close }: { ids: string[]; close: () => void }) {
  const [price, setPrice] = useState("0");
  const [error, setError] = useState("");
  return (
    <PriceInner
      ids={ids}
      close={close}
      price={price}
      setPrice={setPrice}
      error={error}
      setError={setError}
    />
  );
}
import { useUI } from "./ui";
function PriceInner({
  ids,
  close,
  price,
  setPrice,
  error,
  setError,
}: {
  ids: string[];
  close: () => void;
  price: string;
  setPrice: (v: string) => void;
  error: string;
  setError: (v: string) => void;
}) {
  const { t, act, busy } = useUI();
  return (
    <Modal title={t("bulkPrice")} close={close}>
      <Field label={t("changePrices")} hint={t("gdBulkPriceHint")}>
        <GuidedInput data-help-id="App.058" value={price} onChange={(e) => setPrice(e.target.value)} />
      </Field>
      {error && <p role="alert">{error}</p>}
      <div className="modal-actions">
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="App.059"
          disabled={busy}
          className="primary"
          onClick={() => {
            void (async () => {
              await act("bulkPrice", { ids, price: scaled(price, 2) });
              close();
            })().catch((e) => setError(errorText(e)));
          }}
        >
          {t("save")}
        </HelpButton>
      </div>
    </Modal>
  );
}
