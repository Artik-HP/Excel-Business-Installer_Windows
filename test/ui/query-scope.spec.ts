import {test as base,expect} from "@playwright/test";
import {build} from "esbuild";
import fs from "node:fs";
import path from "node:path";
const test=base.extend({browser:[async({playwright},use)=>{
  const executablePath=[playwright.chromium.executablePath(),path.join(process.env.PROGRAMFILES??"","Google/Chrome/Application/chrome.exe"),path.join(process.env["PROGRAMFILES(X86)"]??"","Microsoft/Edge/Application/msedge.exe")].find(p=>fs.existsSync(p));
  const browser=await playwright.chromium.launch({executablePath});await use(browser);await browser.close();
},{scope:"worker"}]});
let script:string;
test.beforeAll(async()=>{
  const result=await build({stdin:{resolveDir:process.cwd(),loader:"tsx",contents:`
    import React,{useState} from "react";
    import {createRoot} from "react-dom/client";
    import {Context} from "./src/renderer/ui";
    import {useQueryState} from "./src/renderer/useQuery";
    window.pendingQueries=[];
    window.storeflow={call:()=>new Promise(resolve=>window.pendingQueries.push(resolve))};
    const snapshot={demo:false};
    function Result(){const q=useQueryState("attention",{});return <output data-testid="value">{q.data??"cleared"}</output>}
    function Harness(){const [role,setRole]=useState("owner"),[id,setId]=useState("same-id"),[demo,setDemo]=useState(false);snapshot.demo=demo;return <Context.Provider value={{data:snapshot,period:{},session:{protected:true,user:{id,role}},t:k=>k}}><button onClick={()=>setRole("viewer")}>role</button><button onClick={()=>setId("other-id")}>principal</button><button onClick={()=>setDemo(true)}>demo</button><Result/></Context.Provider>}
    createRoot(document.getElementById("root")).render(<Harness/>);
  `},bundle:true,write:false,format:"iife",platform:"browser",jsx:"automatic",loader:{".md":"text"},define:{"process.env.NODE_ENV":'"production"'}});
  script=result.outputFiles[0].text;
});
test.beforeEach(async({page})=>{await page.setContent('<div id="root"></div>');await page.addScriptTag({content:script});});
test("role loss clears a loaded query even when the snapshot object is unchanged",async({page})=>{
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {pendingQueries:unknown[]}).pendingQueries.length)).toBe(1);
  await page.evaluate(()=>(window as unknown as {pendingQueries:((value:string)=>void)[]}).pendingQueries[0]("OWNER_DATA"));await expect(page.getByTestId("value")).toHaveText("OWNER_DATA");
  await page.getByRole("button",{name:"role",exact:true}).click();await expect(page.getByTestId("value")).toHaveText("cleared");
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {pendingQueries:unknown[]}).pendingQueries.length)).toBe(2);
  await page.evaluate(()=>(window as unknown as {pendingQueries:((value:string)=>void)[]}).pendingQueries[1]("VIEWER_DATA"));await expect(page.getByTestId("value")).toHaveText("VIEWER_DATA");
});
for(const scope of ["principal","demo"])test(`late reply cannot return data from the previous ${scope}`,async({page})=>{
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {pendingQueries:unknown[]}).pendingQueries.length)).toBe(1);
  await page.getByRole("button",{name:scope,exact:true}).click();await expect(page.getByTestId("value")).toHaveText("cleared");
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {pendingQueries:unknown[]}).pendingQueries.length)).toBe(2);
  await page.evaluate(()=>(window as unknown as {pendingQueries:((value:string)=>void)[]}).pendingQueries[1]("CURRENT_DATA"));await expect(page.getByTestId("value")).toHaveText("CURRENT_DATA");
  await page.evaluate(()=>(window as unknown as {pendingQueries:((value:string)=>void)[]}).pendingQueries[0]("OLD_DATA"));await page.waitForTimeout(100);await expect(page.getByTestId("value")).toHaveText("CURRENT_DATA");
});
