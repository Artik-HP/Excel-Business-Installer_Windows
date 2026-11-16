import {test,expect,_electron,type ElectronApplication,type Page} from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {execFileSync,type ChildProcess} from "node:child_process";
import {once} from "node:events";
import {DatabaseSync} from "node:sqlite";
import ExcelJS from "exceljs";
import {tradeRecipeSchema} from "../../src/shared/trading";
import type {WorkflowRow,RunDetail} from "../../src/shared/workflow";
import {docScreenshot} from "./doc-screenshot";
import {UserStore} from "../../src/core/auth/users";

let root:string,input:string,output:string,source:string,app:ElectronApplication,page:Page,processHandle:ChildProcess|undefined;
const recipe=()=>tradeRecipeSchema.parse({version:1,mapping:{sku:"SKU",store:"Store",stock:"Stock"},rules:[{name:"Move 5",mode:"fixed",fixed:5,sources:["A"],targets:["B"]}]});
async function start(login=false){const env={...Object.fromEntries(Object.entries(process.env).filter((e):e is [string,string]=>e[1]!==undefined)),STOREFLOW_TEST_DATA:path.join(root,"data"),STOREFLOW_TEST_FAST_POLL:"1"};delete (env as Record<string,string>).ELECTRON_RUN_AS_NODE;app=await _electron.launch({executablePath:process.env.STOREFLOW_PACKAGED_EXE,args:process.env.STOREFLOW_PACKAGED_EXE?["--verify"]:["."],env});processHandle=app.process();page=await app.firstWindow();await expect(login?page.getByRole("form",{name:"Вход в программу"}):page.getByRole("heading",{name:"Главная",exact:true})).toBeVisible();}
async function kill(){const child=processHandle;if(child?.pid&&child.exitCode===null){const closed=once(child,"close",{signal:AbortSignal.timeout(10000)});execFileSync("taskkill.exe",["/PID",String(child.pid),"/T","/F"],{windowsHide:true,stdio:"ignore"});await closed;}}
test.beforeEach(async()=>{root=fs.mkdtempSync(path.join(os.tmpdir(),"sf-trade-workflow-ui-"));input=path.join(root,"input");output=path.join(root,"output");fs.mkdirSync(input);fs.mkdirSync(output);source=path.join(input,"stock.xlsx");const book=new ExcelJS.Workbook();book.addWorksheet("Stock").addRows([["SKU","Store","Stock"],["001","A",20],["001","B",0]]);await book.xlsx.writeFile(source);await start();});
test.afterEach(async({},info)=>{await kill();if(path.dirname(path.resolve(root))!==path.resolve(os.tmpdir())||!path.basename(root).startsWith("sf-trade-workflow-ui-"))throw Error("Unsafe cleanup");if(info.status===info.expectedStatus)fs.rmSync(root,{recursive:true,force:true,maxRetries:20,retryDelay:200});});
const call=<T>(action:string,payload:unknown={})=>page.evaluate(([a,p])=>window.storeflow.call<T>(a as never,p),[action,payload] as const);
async function choose(file?:string){await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:!file,filePaths:file?[file]:[]});},file);}
const nav=()=>page.locator("nav").getByRole("button",{name:"Автоматизация",exact:true}).click();
async function create(enabled=false){
  await call("tradeTemplateSave",{name:"Move 5",recipe:recipe()});await nav();await page.getByRole("button",{name:"Создать сценарий",exact:true}).click();
  const editor=page.getByRole("dialog",{name:"Новый сценарий",exact:true});await editor.getByLabel("Название",{exact:true}).fill("Trade run");if(enabled)await editor.getByLabel("Включён",{exact:true}).check();
  const when=editor.getByRole("group",{name:"Когда",exact:true});await when.getByLabel("Как запускать",{exact:true}).selectOption("folder");await choose(input);await when.getByRole("button",{name:"Выбрать папку: Папка",exact:true}).click();
  await editor.getByLabel("Добавить шаг",{exact:true}).selectOption("tradePlan");const step=editor.getByRole("group",{name:"1. Торговый рецепт → план XLSX",exact:true});await step.getByLabel("Сохранённый торговый рецепт",{exact:true}).selectOption("Move 5");await choose(output);await step.getByRole("button",{name:"Выбрать папку: Папка результата XLSX",exact:true}).click();await expect(step).toContainText("Правил в снимке: 1");
  await editor.getByRole("button",{name:"Сохранить сценарий",exact:true}).click();await expect(editor).toHaveCount(0);return (await call<WorkflowRow[]>("workflowList")).find(w=>w.name==="Trade run")!;
}
const row=()=>page.getByRole("row",{name:/Trade run/});
async function manual(){await choose(source);await row().getByRole("button",{name:"Проверить на файле…: Trade run",exact:true}).click();await expect(page.getByRole("tab",{name:"Запуски",exact:true})).toHaveAttribute("aria-selected","true");await expect(row()).toContainText("выполнен",{timeout:20000});}

test("creates a recipe workflow, restarts, runs the frozen recipe and shows a typed report at 1024px",async()=>{
  const workflow=await create();const changed=recipe();changed.rules[0].fixed=9;await call("tradeTemplateSave",{name:"Move 5",recipe:changed});
  await kill();await start();await nav();await manual();await row().getByRole("button",{name:"Подробнее: Trade run",exact:true}).click();const detail=page.getByRole("dialog",{name:"Trade run",exact:true});await expect(detail.getByRole("region",{name:"Результат торгового расчёта"})).toContainText("Количество к перемещению");
  const runs=await call<RunDetail[]>("workflowRuns",{limit:10}),result=await call<RunDetail>("workflowRunDetail",{id:runs[0].id});expect(result.tradeResult).toMatchObject({quantity:5,rows:2,lines:1});
  const book=new ExcelJS.Workbook();await book.xlsx.readFile(path.join(output,result.tradeResult!.output));expect(book.worksheets[0].getCell("A2").value).toBe("001");expect(book.worksheets[0].getCell("E2").value).toBe(5);
  await page.setViewportSize({width:1024,height:850});await detail.getByText("SHA-256",{exact:true}).click();expect(await detail.evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);await page.screenshot({path:docScreenshot("docs/screenshots/trade-workflow-1024.png")});
  if(process.env.STOREFLOW_TRADE_EVIDENCE){const dest=process.env.STOREFLOW_TRADE_EVIDENCE;fs.mkdirSync(dest,{recursive:true});fs.copyFileSync(path.join(output,result.tradeResult!.output),path.join(dest,"trade-plan.xlsx"));fs.copyFileSync(source,path.join(dest,"input.xlsx"));fs.writeFileSync(path.join(dest,"run.json"),JSON.stringify({workflowId:workflow.id,...result},null,2));}
});
test("an enabled workflow ignores old/temp files and processes one new workbook once",async()=>{
  await create(true);fs.copyFileSync(source,path.join(input,"~$stock.xlsx"));fs.copyFileSync(source,path.join(input,"next.xlsx"));await page.getByRole("tab",{name:"Запуски",exact:true}).click();await expect(row()).toContainText("next.xlsx",{timeout:20000});await expect(row()).toContainText("выполнен",{timeout:20000});await page.waitForTimeout(1500);expect(await call<unknown[]>("workflowRuns",{limit:10})).toHaveLength(1);expect(fs.readdirSync(output).filter(n=>n.endsWith(".xlsx"))).toHaveLength(1);
});
test("cancelled native file selection stays on the scenario list without a run",async()=>{
  await create();await choose();await row().getByRole("button",{name:"Проверить на файле…: Trade run",exact:true}).click();await expect(page.getByRole("tab",{name:"Сценарии",exact:true})).toHaveAttribute("aria-selected","true");expect(await call<unknown[]>("workflowRuns",{limit:10})).toEqual([]);expect(fs.readdirSync(output)).toEqual([]);
});
test("retry after an injected lost journal reuses the verified report after restart without the input",async()=>{
  // After a forced Windows shutdown, mapped WAL handles can briefly prevent the host
  // SQLite connection from truncating its journal (SQLITE_IOERR_TRUNCATE). Wait for
  // the fixture write to become possible; the application's retry is still asserted once.
  await create();await manual();const runs=await call<{id:string}[]>("workflowRuns",{limit:10});await kill();await expect(async()=>{const db=new DatabaseSync(path.join(root,"data/storeflow.sqlite"));try{db.prepare("UPDATE workflow_runs SET status='failed',step=0,error='synthetic lost journal' WHERE id=?").run(runs[0].id);}finally{db.close();}}).toPass({timeout:10000,intervals:[100,250,500]});fs.unlinkSync(source);await start();await nav();await page.getByRole("tab",{name:"Запуски",exact:true}).click();await row().getByRole("button",{name:"Повторить этот запуск",exact:true}).click();await expect(row()).toContainText("выполнен",{timeout:20000});expect(fs.readdirSync(output).filter(n=>n.endsWith(".xlsx"))).toHaveLength(1);
});
test("new fields and validation use Ukrainian and English with keyboard dismissal",async()=>{
  for(const code of ["uk","en"]){
    await page.locator("nav").getByRole("button",{name:/^(Настройки|Settings|Налаштування)$/}).click();await page.getByLabel(/^(Язык|Language|Мова)$/).first().selectOption(code);
    await page.locator("nav").getByRole("button",{name:code==="en"?"Automation":"Автоматизація",exact:true}).click();await page.getByRole("button",{name:code==="en"?"Create workflow":"Створити сценарій",exact:true}).click();
    const editor=page.getByRole("dialog");await editor.getByLabel(code==="en"?"Add a step":"Додати крок",{exact:true}).selectOption("tradePlan");await expect(editor.getByLabel(code==="en"?"XLSX sheet name":"Назва аркуша XLSX",{exact:true})).toHaveValue("Stock");await expect(editor).toContainText(code==="en"?"Library changes":"Зміни бібліотеки");await page.keyboard.press("Escape");await expect(editor).toHaveCount(0);
  }
});

test("protected users see only permitted workflows and revoked direct calls cannot run a trade",async()=>{
  const workflow=await create();await kill();const users=new UserStore(path.join(root,"data/users.json"));users.create({name:"Alice",role:"owner",pin:"4321"});users.create({name:"Viewer",role:"viewer",pin:"6543"});await start(true);
  const signIn=async(name:string,pin:string)=>{const form=page.getByRole("form",{name:"Вход в программу"});await form.getByLabel("Имя пользователя").fill(name);await form.getByLabel("PIN",{exact:true}).fill(pin);await form.getByRole("button",{name:"Войти",exact:true}).click();await expect(page.locator(".user-chip")).toContainText(name);};
  await signIn("Alice","4321");await nav();await manual();await page.getByRole("button",{name:"Заблокировать",exact:true}).evaluate(e=>(e as HTMLButtonElement).click());await expect(page.getByRole("form",{name:"Вход в программу"})).toBeVisible();
  await expect(call("workflowRunFile",{id:workflow.id})).rejects.toThrow(/вход/i);
  await signIn("Viewer","6543");for(const action of ["workflowList","workflowRunFile","workflowRuns"])await expect(call(action,action==="workflowList"?{}:action==="workflowRuns"?{limit:10}:{id:workflow.id})).rejects.toThrow(/прав/i);
  expect(fs.readdirSync(output).filter(n=>n.endsWith(".xlsx"))).toHaveLength(1);
});
