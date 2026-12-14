import { test } from "./profile-fixture";
import { expect,_electron,type ElectronApplication,type Page} from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {Service} from "../../src/core/service";
import {actions} from "../../src/shared/contracts";
import {workflowDef} from "../../src/shared/workflow";
import type {ReorderPlan} from "../../src/shared/purchasing";

// Продажи должны попадать в 30-дневное окно планировщика при любой дате запуска, поэтому даты фикстуры считаются от текущего времени.
const daysAgo=(days:number)=>new Date(Date.now()-days*24*3600*1000).toISOString();
let app:ElectronApplication,page:Page,profile:string;
let ids:{a:string;b:string;product:string;orderProduct:string;supplier:string;sale:string;receipt:string;reservation:string;workflow:string};
const call=<T>(action:string,input:unknown={})=>page.evaluate(([a,i])=>window.storeflow.call<T>(a as never,i),[action,input] as const);
const nav=(name:string)=>page.locator("nav").getByRole("button",{name,exact:true}).click();
test.beforeEach(async({profile: directory})=>{
  profile=directory;
  const svc=new Service(profile),l=svc.ledger;
  try {
    const a=l.saveStore({name:"А-553",address:"",contact:"",active:true}),b=l.saveStore({name:"Б-553",address:"",contact:"",active:true});
    const supplier=l.saveSupplier({name:"Поставщик-553",contact:""});
    const product=l.saveProduct({sku:"D1-553",name:"Чай-553",cost:10000,price:15000,minimum:8000,supplier:supplier.id});
    const receipt=l.post({id:randomUUID(),kind:"receipt",store:a.id,lines:[{product:product.id,qty:10000,batch:{code:"EXPIRED-553",expiry:"2099-01-01"}}],created:daysAgo(4)});
    const sale=l.post({id:randomUUID(),kind:"sale",store:a.id,lotPolicy:"fifo",lines:[{product:product.id,qty:3000}],created:daysAgo(3)});
    l.returnSale({id:randomUUID(),sale:sale.id,lines:[{line:l.lines(sale.id)[0].id,qty:1000}]});
    const reservation=l.reserve(actions.reservationCreate.parse({id:randomUUID(),store:a.id,product:product.id,qty:2000,until:"2099-01-01"}));
    // Synthetic ageing fixture: the valid reservation has survived past its due date.
    svc.db.run("UPDATE reservations SET until='2026-01-02' WHERE id=?",reservation.id);
    const transfer=l.post({id:randomUUID(),kind:"transfer",store:a.id,target:b.id,lotPolicy:"fifo",lines:[{product:product.id,qty:1000}]});l.receiveTransfer(transfer.id);
    const expired=l.saveProduct({sku:"EXPIRED-553",name:"Партия-553"});
    l.post({id:randomUUID(),kind:"receipt",store:a.id,lines:[{product:expired.id,qty:1000,batch:{code:"EXPIRED-553",expiry:"2026-11-17"}}]});
    const orderProduct=l.saveProduct({sku:"MOQ-553",name:"Упаковка-553",cost:1250,price:2000,minimum:8000,maximum:15000,supplier:supplier.id});
    l.post({id:randomUUID(),kind:"receipt",store:a.id,lines:[{product:orderProduct.id,qty:8000}]});
    l.saveProductSupplier({product:orderProduct.id,supplier:supplier.id,price:1250,pack:4000,moq:12000,code:"",note:"",leadDays:0,primary:true});
    l.saveProduct({sku:"QUALITY-553",name:"Без поставщика-553",minimum:1000});
    const def=workflowDef.parse({name:"Ошибка-553",enabled:false,trigger:{kind:"manual"},steps:[{id:randomUUID(),kind:"notify",message:"Контроль"}]});
    const wf=svc.workflow.save(undefined,def);
    svc.db.run("INSERT INTO workflow_runs(id,workflow,name,trigger_kind,created,status,def,error) VALUES(?,?,?,'manual',?,'failed',?,'Контрольный отказ')",randomUUID(),wf.id,def.name,new Date().toISOString(),JSON.stringify(def));
    ids={a:a.id,b:b.id,product:product.id,orderProduct:orderProduct.id,supplier:supplier.id,sale:sale.id,receipt:receipt.id,reservation:reservation.id,workflow:wf.id};
  } finally {svc.workflow.dispose();svc.db.close();}
  const env=Object.fromEntries(Object.entries(process.env).filter((e):e is [string,string]=>e[1]!==undefined));delete env.ELECTRON_RUN_AS_NODE;
  app=await _electron.launch({executablePath:process.env.STOREFLOW_PACKAGED_EXE,args:process.env.STOREFLOW_PACKAGED_EXE?["--verify"]:["."],env:{...env,STOREFLOW_TEST_DATA:profile}});
  page=await app.firstWindow();await expect(page.getByRole("heading",{name:"Главная",exact:true})).toBeVisible();
  const win=await app.browserWindow(page);await win.evaluate(w=>{w.setIgnoreMouseEvents(true);w.focus();});
});
test.afterEach(async()=>{await app?.close();});

test("critical-only filter hides warnings and restores them when cleared",async()=>{
  const panel=page.getByRole("region",{name:"Требует внимания",exact:true});
  const filter=panel.getByRole("checkbox",{name:"Только критичные проблемы"});
  const warning=panel.getByText("Просроченный активный резерв",{exact:false});
  await expect(warning).toBeVisible();
  await filter.check();
  await expect(panel).toContainText("Истёк срок партии");
  await expect(warning).toHaveCount(0);
  await filter.uncheck();
  await expect(warning).toBeVisible();
});

test("N1 four causes, targeted reservation, refresh removes the resolved issue",async()=>{
  const panel=page.getByRole("region",{name:"Требует внимания",exact:true});
  await expect(panel).toContainText("Просроченный активный резерв");await expect(panel).toContainText("Истёк срок партии");await expect(panel).toContainText("Ошибка или решение автоматизации");await expect(panel).toContainText("Низкий доступный запас");
  const row=panel.getByRole("row").filter({hasText:"Просроченный активный резерв"});await row.getByRole("button",{name:"Открыть причину"}).click();
  const detail=page.getByRole("dialog",{name:"Просроченный активный резерв",exact:true});await expect(detail).toContainText("Чай-553");
  await detail.getByRole("button",{name:"Снять резерв",exact:true}).click();
  await page.getByRole("dialog",{name:"Подтверждение",exact:true}).getByRole("button",{name:"Подтверждение",exact:true}).click();
  await expect(detail).toContainText("В проверенных источниках проблем нет");await page.keyboard.press("Escape");
  await expect(panel.getByRole("row").filter({hasText:"Просроченный активный резерв"})).toHaveCount(0);
  await panel.getByRole("row").filter({hasText:"Ошибка или решение автоматизации"}).getByRole("button",{name:"Открыть причину"}).click();
  const automation=page.getByRole("dialog",{name:"Ошибка или решение автоматизации",exact:true});await expect(automation).toContainText("Контрольный отказ");await expect(automation).not.toContainText("wfRunStatus_");
  await page.keyboard.press("Escape");
  await call("workflowRun",{id:ids.workflow});
  await expect(panel.getByRole("row").filter({hasText:"Ошибка или решение автоматизации"})).toHaveCount(0);
});

test("N2 D1 history agrees with stock; document return keeps object and context",async()=>{
  await nav("Товары");const row=page.getByRole("row").filter({hasText:"D1-553"});
  const open=row.getByRole("button",{name:"История и связи товара"});await open.click();
  const story=page.getByRole("dialog",{name:"История и связи товара",exact:true});
  await story.getByLabel("Магазин",{exact:true}).selectOption(ids.a);
  await expect(story).toContainText("На конец периода");await expect(story).toContainText("Доступно: 5");
  const result=await call<{closing:number;current:{physical:number;value:number;available:number}}>("productStory",{product:ids.product,store:ids.a});
  expect(result).toMatchObject({closing:7000,current:{physical:7000,value:70000,available:5000}});
  await story.getByRole("button",{name:new RegExp(`Документ ${ids.sale.slice(0,8)}`)}).click();
  const document=page.getByRole("dialog",{name:"Документ",exact:true});await expect(document).toContainText(ids.sale);await expect(document).toContainText("450");
  await page.keyboard.press("Escape");await expect(story).toBeVisible();await expect(story.getByLabel("Магазин",{exact:true})).toHaveValue(ids.a);
  await story.getByRole("button",{name:new RegExp(`Документ ${ids.receipt.slice(0,8)}`)}).click();await expect(document).toContainText("Стоимость запасов");await expect(document).not.toContainText("Себестоимость продаж");await page.keyboard.press("Escape");
  await page.screenshot({path:test.info().outputPath("story-ui.png")});
});

test("N3 quality separates integrity, edits a concrete product, and exports only a summary",async()=>{
  await nav("Настройки");const panel=page.getByRole("region",{name:"Качество каталога",exact:true});
  await panel.getByRole("button",{name:"Проверить каталог",exact:true}).click();
  await expect(panel).toContainText("Учётная целостность");await expect(panel).toContainText("Нарушений нет");
  await panel.locator("summary").filter({hasText:"Пополняемый товар без активного поставщика"}).click();
  const row=panel.getByRole("row").filter({hasText:"QUALITY-553"});await row.getByRole("button",{name:"Изменить",exact:true}).click();
  await expect(page.getByRole("dialog",{name:"Изменить",exact:true})).toBeVisible();await expect(page.getByLabel("Артикул",{exact:true})).toHaveValue("QUALITY-553");await page.keyboard.press("Escape");
  const output=path.join(profile,"quality.xlsx");await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},output);
  await panel.getByRole("button",{name:"Экспорт сводки правил",exact:true}).click();await expect.poll(()=>fs.existsSync(output)).toBe(true);
});

test("N4 D3 compare budget on one snapshot then create one allowed draft",async()=>{
  await nav("Закупки");await page.locator(".purchasing-page").getByLabel("Магазин",{exact:true}).selectOption(ids.a);
  await page.getByLabel("Бюджет на закупку (необязательно)").fill("100");await page.getByRole("button",{name:"Рассчитать",exact:true}).click();
  let row=page.getByRole("row").filter({hasText:"MOQ-553"});await row.locator("summary").filter({hasText:"Как рассчитано"}).click();await expect(row).toContainText("не вошло в бюджет");await expect(row).toContainText("12");
  await page.getByRole("button",{name:"Сохранить как базу сравнения",exact:true}).click();await page.getByLabel("Бюджет на закупку (необязательно)").fill("600");
  await page.getByRole("button",{name:"Сравнить с базой",exact:true}).click();const comparison=page.getByRole("region",{name:"Общий снимок",exact:true});await expect(comparison).toContainText("Базовый план");await expect(comparison).toContainText("Вариант");
  await expect(comparison.getByRole("row").filter({hasText:"Вариант"}).getByRole("cell").nth(2)).toHaveText(/^16 /);
  row=page.getByRole("row").filter({hasText:"MOQ-553"});await expect(row).toContainText("12");
  await page.getByRole("button",{name:"Создать черновик заказа",exact:true}).click();await expect(page.getByRole("status").filter({hasText:"Создан черновик"})).toBeVisible();
  const orders=await call<{id:string}[]>("purchases",{status:"all",store:ids.a});expect(orders).toHaveLength(1);
});

test("N4 changing data after preview blocks direct create and preserves form input",async()=>{
  await nav("Закупки");await page.locator(".purchasing-page").getByLabel("Магазин",{exact:true}).selectOption(ids.a);await page.getByLabel("Бюджет на закупку (необязательно)").fill("250");
  const p=await call<ReorderPlan>("purchasePlan",{store:ids.a});await call("reservationRelease",{id:ids.reservation});
  const error=await call("purchasePlanCreate",{token:p.token,request:randomUUID(),supplier:ids.supplier,lines:[{product:ids.orderProduct,qty:12000,price:1250}]}).then(()=>"",e=>String(e));expect(error).toContain("устарел");
  await expect(page.getByLabel("Бюджет на закупку (необязательно)")).toHaveValue("250");
});

test("H3 search ranks task articles and H4 full chapter keeps the edited form",async()=>{
  await nav("Справка");await page.getByRole("searchbox",{name:"Поиск по инструкции"}).fill("как вернуть часть продажи");
  await expect(page.getByRole("article").getByRole("link",{name:"Продажи и возвраты",exact:true}).first()).toBeVisible();
  await nav("Товары");await page.getByRole("button",{name:"Добавить товар",exact:true}).click();const field=page.getByLabel("Артикул",{exact:true});await field.fill("KEEP-CHAPTER");await field.focus();await page.keyboard.press("F1");
  await page.locator(".help-tooltip").getByRole("button",{name:"Подробнее в справке"}).click();const article=page.getByRole("dialog",{name:"Артикул товара",exact:true});
  await article.getByRole("button",{name:/Руководство пользователя, глава/}).click();await expect(article.locator("#context-manual-артикул-товара")).toBeVisible();
  await page.keyboard.press("Escape");await expect(field).toHaveValue("KEEP-CHAPTER");await expect(field).toBeFocused();
});

test("H5 four new lessons finish without posting, ordering or restoring business data",async()=>{
  const before=await call("snapshot");
  for(const title of ["Первый приход","Продажа и частичный возврат","Закупка и сравнение варианта","Копия и безопасное восстановление"]) {
    await nav("Справка");await page.getByRole("button",{name:title,exact:true}).click();
    const lesson=page.getByRole("complementary",{name:title,exact:true});await expect(lesson).toBeVisible();
    for(let step=0;step<3;step++)await lesson.getByRole("button",{name:"Далее",exact:true}).click();
    await lesson.getByRole("button",{name:"Завершить урок",exact:true}).click();await expect(lesson).toHaveCount(0);
    expect(await call("snapshot")).toEqual(before);
  }
});

type Gate={waiting:boolean;release?:()=>void};
async function holdAttention(store:string) {
  await app.evaluate(({ipcMain},match)=>{
    const handlers=(ipcMain as unknown as {_invokeHandlers:Map<string,(event:unknown,action:string,input:Record<string,unknown>)=>Promise<unknown>>})._invokeHandlers;
    const original=handlers.get("storeflow:call")!,gate:Gate={waiting:false};
    (globalThis as unknown as {__sf553Gate:Gate}).__sf553Gate=gate;let held=false;
    ipcMain.removeHandler("storeflow:call");ipcMain.handle("storeflow:call",async(event,action:string,input:Record<string,unknown>)=>{
      const result=await original(event,action,input);
      if(!held&&action==="attention"&&input.store===match){held=true;gate.waiting=true;await new Promise<void>(resolve=>{gate.release=resolve;});}
      return result;
    });
  },store);
}
test("D6 attention keeps store B when a real store A response arrives late",async()=>{
  const store=page.getByRole("combobox",{name:"Магазин",exact:true}),panel=page.getByRole("region",{name:"Требует внимания",exact:true});
  await holdAttention(ids.a);await store.selectOption(ids.a);
  await expect.poll(()=>app.evaluate(()=>(globalThis as unknown as {__sf553Gate:Gate}).__sf553Gate.waiting)).toBe(true);
  await store.selectOption(ids.b);await expect(panel).toContainText("Б-553");await expect(panel).not.toContainText("А-553");
  await app.evaluate(()=>(globalThis as unknown as {__sf553Gate:Gate}).__sf553Gate.release?.());
  await page.waitForTimeout(250);await expect(panel).toContainText("Б-553");await expect(panel).not.toContainText("А-553");
});

test("H6 attention hover and keyboard remain readable in both themes at 100/125/150/200 percent zoom",async()=>{
  const win=await app.browserWindow(page);await win.evaluate(w=>w.setSize(1100,900));
  await page.evaluate(()=>{
    const records:unknown[]=[];(window as unknown as {__sf553Events:unknown[]}).__sf553Events=records;
    for(const kind of ["pointerover","pointerout","focusin","focusout"])document.addEventListener(kind,e=>{
      const el=e.target as HTMLElement,related=(e as PointerEvent).relatedTarget as HTMLElement|null;
      records.push({time:performance.now(),kind,tag:el?.tagName,topic:el?.dataset?.helpTopic,id:el?.dataset?.helpId,related:related?.tagName,relatedTopic:related?.dataset?.helpTopic});
    },true);
  });
  try {
  for(const theme of ["light","dark"]) {
    await nav("Настройки");await page.getByRole("combobox",{name:"Тема",exact:true}).selectOption(theme);await nav("Главная");
    // KPI loading lives above the attention heading and moves it when removed.
    // Begin the physical-pointer scenario after that real data/layout transition.
    await expect(page.getByRole("region",{name:"Требует внимания",exact:true}).getByRole("status").filter({hasText:"Проверено"})).toBeVisible();
    await expect(page.getByRole("status").filter({hasText:/Загрузка/})).toHaveCount(0);
    for(const zoom of [1,1.25,1.5,2]) {
      await test.step(`${theme} zoom ${zoom}`,async()=>{
      await win.evaluate((w,z)=>w.webContents.setZoomFactor(z),zoom);
      const heading=page.getByRole("heading",{name:"Требует внимания",exact:true});await heading.scrollIntoViewIfNeeded();await heading.hover();
      const popup=page.locator(".help-tooltip");await expect(popup).toBeVisible();await expect(popup).toContainText("Список показывает проверенные причины");
      const bounds=await popup.boundingBox(),viewport=await page.evaluate(()=>({w:innerWidth,h:innerHeight}));expect(bounds).toBeTruthy();expect(bounds!.x).toBeGreaterThanOrEqual(-1);expect(bounds!.y).toBeGreaterThanOrEqual(-1);expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(viewport.w+1);expect(bounds!.y+bounds!.height).toBeLessThanOrEqual(viewport.h+1);
      // Electron capture uses the actual zoomed webContents viewport. CDP screenshots
      // on this Windows/Electron combination returned a blank, wrongly clipped image at zoom >1.
      const png=await win.evaluate(async w=>(await w.webContents.capturePage()).toPNG().toString("base64"));
      fs.writeFileSync(test.info().outputPath(`help-${theme}-${zoom*100}.png`),Buffer.from(png,"base64"));
      await page.keyboard.press("Escape");await heading.focus();await page.keyboard.press("F1");await expect(popup).toBeVisible();await page.keyboard.press("Escape");
      });
    }
    await win.evaluate(w=>w.webContents.setZoomFactor(1));
  }
  } finally {fs.writeFileSync(test.info().outputPath("hover-zoom-events.json"),JSON.stringify(await page.evaluate(()=>(window as unknown as {__sf553Events:unknown[]}).__sf553Events),null,2));}
});
