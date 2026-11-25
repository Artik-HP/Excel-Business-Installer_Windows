import {describe,it,expect} from "vitest";
import fs from "node:fs";
import {parseGuide} from "../src/renderer/markdown";
import {searchGuide} from "../src/renderer/help-search";
import questions from "./fixtures/help-search-553.json";
const book=parseGuide(fs.readFileSync("docs/USER_GUIDE_RU.md","utf8"));
describe("fixed engineering help search set (20 tuning / 10 control)",()=>{
  it("meets 27/30 and control 9/10 top-three without rewriting questions",()=>{
    const results=questions.map(q=>({...q,top:searchGuide(book,q.question).slice(0,3).map(r=>r.section.title)}));
    const hits=results.filter(r=>r.top.includes(r.expected));
    const control=hits.filter(r=>r.split==="control");
    fs.mkdirSync("local-work/stages/20261118-553",{recursive:true});
    fs.writeFileSync("local-work/stages/20261118-553/help-search-results.json",JSON.stringify({at:new Date().toISOString(),hits:hits.length,control:control.length,results},null,2));
    expect(hits.length,JSON.stringify(results.filter(r=>!r.top.includes(r.expected)))).toBeGreaterThanOrEqual(27);
    expect(control.length).toBeGreaterThanOrEqual(9);
  });
  it("bounds input and preserves case/synonym/no-results behavior",()=>{
    expect(searchGuide(book," ")).toEqual([]);expect(searchGuide(book,"x".repeat(301))).toEqual([]);
    expect(searchGuide(book,"ЪЪЪФФФЖЖЖ")).toEqual([]);
    expect(searchGuide(book,"КОПИЯ").map(r=>r.section.id)).toEqual(searchGuide(book,"копия").map(r=>r.section.id));
    expect(searchGuide(book,"товар в пути").slice(0,3).map(r=>r.section.title)).toContain("Склады и остатки");
  });
});
