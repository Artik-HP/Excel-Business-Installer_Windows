import fs from "node:fs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require=createRequire(import.meta.url);
const {compile,functionNames}=require("../../../dist/main/core/table/expr.js");
const {applyClean}=require("../../../dist/main/core/table/clean.js");
const {cleanOpSchema}=require("../../../dist/main/shared/clean.js");
const now=new Date();const date=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-${String(now.getDate()).padStart(2,"0")}`;
const examples={
UPPER:['UPPER("чай")',"ЧАЙ"],LOWER:['LOWER("ЧАЙ")',"чай"],PROPER:['PROPER("чАЙ мИР")',"Чай Мир"],TRIM:['TRIM("  a   b ")',"a b"],CLEAN:['CLEAN("A" & [control] & "B")',"AB"],LEN:['LEN("чай")',"3"],LEFT:['LEFT("00123",2)',"00"],RIGHT:['RIGHT("00123",2)',"23"],MID:['MID("00123",3,2)',"12"],SUBSTITUTE:['SUBSTITUTE("a-b","-","+")',"a+b"],CONCAT:['CONCAT("00","7")',"007"],REPT:['REPT("a",3)',"aaa"],PAD:['PAD("7",3)',"007"],DIGITS:['DIGITS("A-12 B3")',"123"],NORMALIZE:['NORMALIZE("  Ａ  ")',"A"],CONTAINS:['CONTAINS("ЧАЙ","чай")',"TRUE"],STARTSWITH:['STARTSWITH("ЧАЙ","ч")',"TRUE"],ENDSWITH:['ENDSWITH("ЧАЙ","й")',"TRUE"],REGEXMATCH:['REGEXMATCH("AB12","[0-9]+")',"TRUE"],REGEXEXTRACT:['REGEXEXTRACT("AB12","([0-9]+)")',"12"],REGEXREPLACE:['REGEXREPLACE("a1b2","[0-9]","#")',"a#b#"],SPLIT:['SPLIT("a;b;c",";",2)',"b"],TEXT:['TEXT(7,2)',"7.00"],ROUND:['ROUND(1.005,2)',"1.01"],FLOOR:['FLOOR(-1.5)',"-2"],CEIL:['CEIL(-1.5)',"-1"],INT:['INT(-1.5)',"-2"],ABS:['ABS(-5)',"5"],MOD:['MOD(7,3)',"1"],POWER:['POWER(2,3)',"8"],MIN:['MIN(3,1,2)',"1"],MAX:['MAX(3,1,2)',"3"],SUM:['SUM(0.1,0.2)',"0.3"],AVG:['AVG(1,2,3)',"2"],NUM:['NUM("12,5")',"12.5"],IF:['IF(TRUE,"yes",1/0)',"yes"],IFERROR:['IFERROR(1/0,7)',"7"],COALESCE:['COALESCE("",0,3)',"0"],AND:['AND(TRUE,1>0)',"TRUE"],OR:['OR(FALSE,TRUE)',"TRUE"],NOT:['NOT(FALSE)',"TRUE"],ISBLANK:['ISBLANK("")',"TRUE"],ISNUMBER:['ISNUMBER("12,5")',"TRUE"],TODAY:['TODAY()',date],DATE:['DATE(2024,2,29)',"2024-02-29"],PARSEDATE:['PARSEDATE("29.02.2024")',"2024-02-29"],YEAR:['YEAR("2024-02-29")',"2024"],MONTH:['MONTH("2024-02-29")',"2"],DAY:['DAY("2024-02-29")',"29"],ADDDAYS:['ADDDAYS("2024-02-28",1)',"2024-02-29"],DATEDIFF:['DATEDIFF("2024-03-01","2024-02-28")',"2"],FORMATDATE:['FORMATDATE("2024-02-29","DD.MM.YYYY")',"29.02.2024"]
};
const results=[];
for(const name of functionNames){const [expression,expected]=examples[name];try{const actual=compile(expression,["control"]).evaluateText(["\t"]);assert.equal(actual,expected);results.push({kind:"expression",name,expression,expected,actual,status:"PASS"});}catch(error){results.push({kind:"expression",name,expression,expected,status:"FAIL",error:String(error.message)});}}
const t=(headers,rows)=>({headers,rows});
const cleanExamples=[
[{op:"trim"},t(["A"],[["  007  "]]),t(["A"],[["007"]])],
[{op:"case",mode:"upper"},t(["A"],[["чай"]]),t(["A"],[["ЧАЙ"]])],
[{op:"stripChars",keep:"digits"},t(["A"],[["A12!"]]),t(["A"],[["12"]])],
[{op:"removeEmptyRows"},t(["A"],[[""],["1"]]),t(["A"],[["1"]])],
[{op:"removeEmptyColumns"},t(["A","B"],[["1",""]]),t(["A"],[["1"]])],
[{op:"dedupe"},t(["A"],[["1"],["1"]]),t(["A"],[["1"]])],
[{op:"toNumber",columns:["A"]},t(["A"],[["12,5"]]),t(["A"],[["12.5"]])],
[{op:"toDate",columns:["A"]},t(["A"],[["29.02.2024"]]),t(["A"],[["2024-02-29"]])],
[{op:"toText"},t(["A"],[["007"]]),t(["A"],[["007"]])],
[{op:"padLeft",columns:["A"],width:3,char:"0"},t(["A"],[["7"]]),t(["A"],[["007"]])],
[{op:"split",mode:"delimiter",column:"A",delimiter:";",names:["X","Y"]},t(["A"],[["a;b"]]),null],
[{op:"merge",columns:["A","B"],name:"C",separator:"-"},t(["A","B"],[["a","b"]]),null],
[{op:"compute",name:"C",expression:"[A]*2"},t(["A"],[["3"]]),null],
[{op:"fill",columns:["A"],mode:"value",value:"x"},t(["A"],[[""]]),t(["A"],[["x"]])],
[{op:"renameColumn",from:"A",to:"B"},t(["A"],[["1"]]),t(["B"],[["1"]])],
[{op:"deleteColumns",columns:["B"]},t(["A","B"],[["1","2"]]),t(["A"],[["1"]])],
[{op:"moveColumn",column:"B",to:0},t(["A","B"],[["1","2"]]),t(["B","A"],[["2","1"]])],
[{op:"replace",find:"a",replaceWith:"b",columns:["A"]},t(["A"],[["a"]]),t(["A"],[["b"]])],
[{op:"filter",rule:{type:"cond",field:"A",op:"eq",value:"1"}},t(["A"],[["1"],["2"]]),t(["A"],[["1"]])],
[{op:"sort",column:"A",direction:"asc",kind:"number"},t(["A"],[["10"],["2"]]),t(["A"],[["2"],["10"]])]
];
for(const [raw,input,expected] of cleanExamples){try{const parsed=cleanOpSchema.parse(raw);const before=JSON.stringify(input);const actual=applyClean(input,[parsed]).table;if(expected){assert.deepEqual({headers:actual.headers,rows:actual.rows},expected);}else{const column=raw.op==="split"?"X":"C";const value=raw.op==="split"?"a":raw.op==="merge"?"a-b":"6";assert.equal(actual.rows[0][actual.headers.indexOf(column)],value);}assert.equal(JSON.stringify(input),before);results.push({kind:"clean",name:raw.op,status:"PASS"});}catch(error){results.push({kind:"clean",name:raw.op,status:"FAIL",error:String(error.message)});}}
const report={at:new Date().toISOString(),summary:{total:results.length,pass:results.filter(r=>r.status==="PASS").length,fail:results.filter(r=>r.status==="FAIL").length},results};
fs.writeFileSync(new URL("./helper-probes.json",import.meta.url),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
