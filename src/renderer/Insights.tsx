import { useState } from "react";
import type { Document, Line, Product } from "../shared/contracts";
import type { AttentionItem, AttentionKind, AttentionResult, ProductStory, QualityResult } from "../shared/insights";
import type { RunDetail } from "../shared/workflow";
import { can, type Capability } from "../shared/permissions";
import type { Key } from "./i18n";
import { Field, Modal, Table, errorText, localizedMessage, useUI } from "./ui";
import { QueryStatus } from "./QueryStatus";
import { useQueryState } from "./useQuery";
import { HelpButton } from "./HoverHelp";
import { ProductForm } from "./Forms";
import { PurchaseDetailModal } from "./PurchaseOrders";

const kindKeys:Record<AttentionKind,Key>={low:"insLow",reservation:"insReservation",expired:"insExpired",soon:"insSoon",automation:"insAutomation",purchase:"insPurchase"};
function useAllowed() {
  const {session}=useUI();
  return (cap:Capability)=>!session.protected || !!session.user && can(session.user.role,cap);
}

export function AttentionPanel() {
  const {t,period,quantity,automationTick}=useUI();
  const [days,setDays]=useState(30), [limit,setLimit]=useState(100), [selected,setSelected]=useState<AttentionItem|null>(null);
  const [criticalOnly,setCriticalOnly]=useState(false);
  const query=useQueryState<AttentionResult>("attention",{store:period.store,soonDays:days,limit,criticalOnly},[automationTick]);
  const result=query.data;
  return <section className="panel insights-panel" aria-label={t("insAttention")}>
    <h2 data-help-topic="attention" tabIndex={0}>{t("insAttention")}</h2>
    <p>{t("insReadOnly")}</p>
    <div className="toolbar"><Field label={t("insSoonDays")} help="attention"><select data-help-topic="attention" value={days} onChange={e=>{setDays(Number(e.target.value));setLimit(100);}}>{[0,7,30,90].map(n=><option key={n}>{n}</option>)}</select></Field>
      <label><input type="checkbox" data-help-topic="attention" checked={criticalOnly} onChange={e=>{setCriticalOnly(e.target.checked);setLimit(100);}}/> {t("insCriticalOnly")}</label>
      <button data-help-topic="attention" onClick={query.retry}>{t("updates")}</button></div>
    <QueryStatus query={query}/>
    {result && <><p role="status">{t("insChecked")}: {new Date(result.checkedAt).toLocaleString()} · {t("insIssues")}: {result.total} · {t("insObjects")}: {result.objects} · {t("insShown")}: {result.rows.length}</p>
      {!period.store && <p className="footnote">{t("insGlobal")}</p>}
      {!result.rows.length ? <p>{t(criticalOnly?"insNoCritical":"insEmpty")}</p> : <Table variableRowHeight headers={[t("status"),t("store"),t("name"),t("quantity"),t("date"),t("actions")]} rows={result.rows.map(r=>[
        <span key={r.id} data-help-topic="attention" tabIndex={0} className={"badge "+(r.severity==="critical"?"amber":"")}>{t(kindKeys[r.kind])} · {t(r.severity==="critical"?"insCritical":"insAttentionWarning")}</span>,r.storeName||"—",`${r.sku} ${r.name}`,r.qty===null?"—":`${quantity(r.qty)} ${r.unit?t(r.unit as Key):""}${r.threshold!==null?`; ${t("minimum")}: ${quantity(r.threshold)}`:""}`,r.date||"—",<button key="open" data-help-topic="attention" onClick={()=>setSelected(r)}>{t("insOpen")}</button>,
      ])}/>}
      {result.total>result.rows.length && <HelpButton data-help-topic="attention" disabled={limit>=500} data-help-disabled-reason={limit>=500?t("stockTruncated").replace("{n}","500"):""} onClick={()=>setLimit(n=>Math.min(n+100,500))}>{t("insMore")}</HelpButton>}
    </>}
    {selected && <AttentionDetail key={selected.id} item={selected} days={days} close={()=>setSelected(null)}/>}
  </section>;
}

function AttentionDetail({item,days,close}:{item:AttentionItem;days:number;close:()=>void}) {
  const {t,act,confirm,busy,quantity}=useUI(), allowed=useAllowed();
  const query=useQueryState<AttentionResult>("attention",{issue:item.id,store:item.store??undefined,soonDays:days,limit:1});
  const live=query.data?.rows[0];
  const [error,setError]=useState("");
  const [order,setOrder]=useState(false);
  return <Modal title={t(kindKeys[item.kind])} close={close}>
    <QueryStatus query={query}/>
    {query.data && !live && <p role="status">{t("insEmpty")}</p>}
    {live && <><p>{live.name} · {live.storeName} · {live.date} · {live.qty===null?"":quantity(live.qty)}</p><p>{t("insReadOnly")}</p>
      {item.kind==="reservation" && allowed("sell") && <HelpButton data-help-topic="ledger" disabled={busy} data-help-disabled-reason={busy?t("loading"):""} onClick={()=>void (async()=>{if(await confirm(t("stReleaseConfirm"))) {await act("reservationRelease",{id:item.entity});query.retry();}})().catch(e=>setError(errorText(e)))}>{t("stRelease")}</HelpButton>}
      {item.product && item.store && <StoryView product={item.product} store={item.store}/>}
      {item.kind==="automation" && <AutomationRecord id={item.entity}/>}
      {item.kind==="purchase" && <button data-help-topic="purchaseExplain" onClick={()=>setOrder(true)}>{t("poOpen")}</button>}
    </>}
    {error && <p role="alert">{error}</p>}
    {order && <PurchaseDetailModal id={item.entity} close={()=>setOrder(false)}/>}
  </Modal>;
}

function AutomationRecord({id}:{id:string}) {
  const {t,act,busy,confirm,automationChanged}=useUI();
  const query=useQueryState<RunDetail>("workflowRunDetail",{id});
  const [error,setError]=useState("");
  const r=query.data;
  return <><QueryStatus query={query}/>{r && <><p>{r.name} · {t(`wfRunStatus_${r.status}` as Key)} · {localizedMessage(r.error)}</p>
    <Table headers={[t("date"),t("description")]} rows={r.log.map(l=>[new Date(l.at).toLocaleString(),localizedMessage(l.message)])}/>
    {r.status==="awaiting" && <HelpButton data-help-topic="automation" disabled={busy} data-help-disabled-reason={busy?t("loading"):""} onClick={()=>void (async()=>{if(await confirm(t("wfApprove"))) {await act("workflowApprove",{id,confirm:true});automationChanged();query.retry();}})().catch(e=>setError(errorText(e)))}>{t("wfApprove")}</HelpButton>}
  </>}{error&&<p role="alert">{error}</p>}</>;
}

export function ProductStoryModal({product,store:initialStore,close}:{product:string;store?:string;close:()=>void}) {
  const {t,data,period}=useUI();
  const [store,setStore]=useState(initialStore??period.store??data.stores[0]?.id??"");
  return <Modal title={t("insHistory")} close={close}>
    <Field label={t("store")} help="story"><select data-help-topic="story" value={store} onChange={e=>setStore(e.target.value)}><option value="">—</option>{data.stores.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
    {store ? <StoryView key={store} product={product} store={store}/> : <p>{t("insStale")}</p>}
  </Modal>;
}

export function StoryView({product,store}:{product:string;store:string}) {
  const {t,period,quantity,money}=useUI();
  const [limit,setLimit]=useState(100), [document,setDocument]=useState<string|null>(null), [order,setOrder]=useState<string|null>(null);
  const query=useQueryState<ProductStory>("productStory",{product,store,from:period.from,to:period.to,limit});
  const r=query.data;
  return <section aria-label={t("insHistory")}><h3 data-help-topic="story" tabIndex={0}>{t("insHistory")}</h3><QueryStatus query={query}/>
    <button data-help-topic="story" onClick={query.retry}>{t("updates")}</button>
    {r && <><p>{r.product.sku} · {r.product.name} · {r.store.name} · {r.from??"—"} → {r.to??"—"}</p><p>{t("insChecked")}: {new Date(r.checkedAt).toLocaleString()}</p><p>{t("insHistoricalHint")}</p><p>{t("insTimeHint")} {r.unknownTimes}</p>{r.unknownTimes>0&&<p className="notice" role="note">{t("insTimeUnknown")}</p>}
      <Table headers={[t("name"),t("quantity"),t("inventoryValue")]} rows={[[t("insOpening"),quantity(r.opening),money(r.openingValue)],[t("insChange"),quantity(r.change),money(r.changeValue)],[t("insClosing"),quantity(r.closing),money(r.closingValue)]]}/>
      <p data-help-topic="story" tabIndex={0}>{t("insCurrent")}: {t("stock")}: {quantity(r.current.physical)} {t(r.product.unit as Key)} · {t("reservations")}: {quantity(r.current.reserved)} · {t("stAvailable")}: {quantity(r.current.available)} · {t("stIncoming")}: {quantity(r.current.incoming)} · {t("poExpected")}: {quantity(r.current.expected)}</p>
      <p>{t("insShown")}: {r.movements.length} / {r.total}</p>
      <Table headers={[t("date"),t("operation"),t("quantity"),t("value"),t("stBalanceAfter"),t("insSource")]} rows={r.movements.map(m=>[
        new Date(m.created).toLocaleString(),t(m.kind as Key),quantity(m.qty),money(m.value),quantity(m.balance),<div key="source"><button data-help-topic="story" onClick={()=>setDocument(m.document)}>{t("stDocument")} {m.document.slice(0,8)}</button>{m.reference&&<button data-help-topic="story" onClick={()=>setDocument(m.reference)}>{t("sale")} {m.reference.slice(0,8)}</button>}</div>,
      ])}/>
      {r.total>r.movements.length&&<HelpButton data-help-topic="story" disabled={limit>=500} data-help-disabled-reason={limit>=500?t("stockTruncated").replace("{n}","500"):""} onClick={()=>setLimit(n=>Math.min(n+100,500))}>{t("insMore")}</HelpButton>}
      <details><summary data-help-topic="story">{t("insCurrent")} · {t("reservations")} ({r.reservationTotal}), {t("lotTitle")} ({r.lotTotal}), {t("stIncoming")} ({r.incomingTotal}), {t("poExpected")} ({r.expectedTotal??"—"})</summary>
        <p>{t("insShown")}: {r.reservations.length}/{r.reservationTotal}, {r.lots.length}/{r.lotTotal}, {r.incoming.length}/{r.incomingTotal}, {r.expected?.length??0}/{r.expectedTotal??"—"}</p>
        <Table headers={[t("insSource"),t("quantity"),t("date")]} rows={[
          ...r.reservations.map(x=>[`${t("reservations")} ${x.id}`,quantity(x.qty),x.until??"—"]),
          ...r.lots.map(x=>[`${t("lotCode")} ${x.code}`,quantity(x.qty),x.expiry??"—"]),
          ...r.incoming.map(x=>[<button key={x.id} data-help-topic="story" onClick={()=>setDocument(x.id)}>{t("transfer")} {x.id.slice(0,8)}</button>,quantity(x.qty),"—"]),
          ...(r.expected??[]).map(x=>[<button key={x.id} data-help-topic="purchaseExplain" onClick={()=>setOrder(x.id)}>{x.number}</button>,quantity(x.qty),x.expected??"—"]),
        ]}/>{r.expected===null&&<p>{t("insExpectedRestricted")}</p>}
      </details>
    </>}
    {document&&<DocumentRecord id={document} close={()=>setDocument(null)}/>}
    {order&&<PurchaseDetailModal id={order} close={()=>setOrder(null)}/>}
  </section>;
}

function DocumentRecord({id,close}:{id:string;close:()=>void}) {
  const {t,quantity,money}=useUI();
  const query=useQueryState<{document:Document;lines:Line[]}>("insightDocument",{id});
  const r=query.data;
  const costLabel=t(r&&["sale","return"].includes(r.document.kind)?"costOfSales":"inventoryValue");
  return <Modal title={t("stDocument")} close={close}><QueryStatus query={query}/>{r&&<><p>{r.document.id} · {t(r.document.kind as Key)} · {r.document.created}</p><p>{t("total")}: {money(r.document.total)} · {costLabel}: {money(r.document.cost)}</p>
    <Table headers={[t("sku"),t("name"),t("quantity"),t("total"),costLabel]} rows={r.lines.map(l=>[l.sku,l.name,quantity(l.qty),money(l.amount),money(l.cost)])}/></>}</Modal>;
}

export function QualityPanel() {
  const {t,act,money}=useUI(), allowed=useAllowed();
  const [enabled,setEnabled]=useState(false), [limit,setLimit]=useState(50), [edit,setEdit]=useState<Product|null>(null), [error,setError]=useState("");
  const query=useQueryState<QualityResult>("catalogQuality",{limit},[],enabled&&allowed("admin"));
  const q=query.data;
  if(!allowed("admin"))return null;
  return <section className="panel" aria-label={t("insQuality")}><h2 data-help-topic="quality" tabIndex={0}>{t("insQuality")}</h2><p>{t("insQualityHint")}</p><p>{t("insPolicyHint")}</p>
    <button data-help-topic="quality" onClick={()=>{setEnabled(true);query.retry();}}>{t("insCheckCatalog")}</button><QueryStatus query={query}/>
    {q&&<><p>{t("insChecked")}: {q.checked} · {new Date(q.checkedAt).toLocaleString()}</p><h3>{t("insIntegrity")}</h3><p role="status">{q.integrity.issues.length?q.integrity.issues.join("; "):t("insClear")} · {q.integrity.version}</p>
      {q.rules.map(r=><details key={r.id}><summary data-help-topic="quality">{t(`insRule_${r.id}` as Key)}: {r.count} · {t(r.status==="clear"?"insClear":r.status==="notApplicable"?"insNotApplicable":"insWarning")}</summary><p>{t("insApplicable")}: {r.applicable} · {t("insShown")}: {r.rows.length}/{r.count}</p>
        <Table headers={[t("sku"),t("name"),t("price"),t("insCostReference"),t("insSource"),t("actions")]} rows={r.rows.map(p=>[p.sku,p.name,money(p.price),money(p.cost),t(p.costSource==="stock"?"insCostStock":"insCostCatalog"),<button key={p.id} data-help-topic="quality" onClick={()=>void act<Product[]>("productSearch",{search:p.sku}).then(rows=>{const product=rows.find(x=>x.id===p.id);if(!product)throw new Error("Товар не найден");setEdit(product);}).catch(e=>setError(errorText(e)))}>{t("edit")}</button>])}/>
      </details>)}
      {q.rules.some(r=>r.count>r.rows.length)&&<HelpButton data-help-topic="quality" disabled={limit>=200} data-help-disabled-reason={limit>=200?t("stockTruncated").replace("{n}","200"):""} onClick={()=>setLimit(n=>Math.min(n+50,200))}>{t("insMore")}</HelpButton>}
      <p>{t("insExportHint")}</p><HelpButton data-help-topic="quality" disabled={!allowed("reports")} data-help-disabled-reason={!allowed("reports")?t("insExpectedRestricted"):""} onClick={()=>void act("catalogQualityExport").catch(e=>setError(errorText(e)))}>{t("insExportSummary")}</HelpButton>
    </>}{error&&<p role="alert">{error}</p>}{edit&&<ProductForm product={edit} close={()=>{setEdit(null);query.retry();}}/>}
  </section>;
}
