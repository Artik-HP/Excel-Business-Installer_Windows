import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { IntegrationStore } from "../../../src/core/integrations/store.js";
import { TelegramCommands } from "../../../src/core/integrations/telegram-commands.js";
import { telegramConfig } from "../../../src/shared/integrations.js";
const valid = { update_id:1, message:{ chat:{id:1234},text:"/stock" } };
const cases = [
  {name:"known valid update with an unknown optional field",updates:[{...valid,extra_field:"new field"}]},
  {name:"malformed update before a valid command",updates:[{update_id:0,message:{chat:{id:1234},text:{invalid:true}}},valid]},
  {name:"synthetic oversized ignored metadata",updates:[{...valid,synthetic_padding:"x".repeat(270000)}]},
];
const results=[];
for(const scenario of cases){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"sf-pass5-telegram-"));
  try{
    const store=new IntegrationStore(path.join(dir,"integrations.json"),{available:()=>true,encrypt:s=>Buffer.from(s),decrypt:b=>b.toString()});
    store.save("telegram",true,telegramConfig.parse({chatId:"1234",receiveCommands:true}));
    store.setSecret("telegram","123456:"+"A".repeat(35));
    let reads=0,sends=0;
    const logs:string[]=[];
    const response=JSON.stringify({ok:true,result:scenario.updates});
    const bot=new TelegramCommands(dir,store,async url=>{
      const method=url.split("/").at(-1);
      if(method==="sendMessage")sends++;
      return new Response(method==="getUpdates"?response:JSON.stringify({ok:true,result:true}));
    },async()=>{reads++;return "synthetic answer";},message=>logs.push(message));
    await bot.poll();
    bot.stop();
    const offsets=fs.readdirSync(dir).filter(f=>f.startsWith("telegram-offset-")).map(f=>JSON.parse(fs.readFileSync(path.join(dir,f),"utf8")).offset);
    results.push({scenario:scenario.name,responseBytes:Buffer.byteLength(response),reads,sends,offsets,logs});
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
console.log(JSON.stringify({results,scope:"Local synthetic transport only. Malformed input and synthetic oversized metadata do not establish that Telegram generates these payloads. No real accounts or messages used."},null,2));
if(results[0].reads!==1||results[0].offsets[0]!==2||results.slice(1).some(r=>r.reads!==0||r.offsets.length!==0))throw new Error("Observed behavior changed: reassess the report");
