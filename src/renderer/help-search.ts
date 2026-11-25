import type { Guide, Section } from "./markdown";

const stop=new Set(["как","где","что","это","для","при","или","почему","нужно","можно","the","how","to","a","и","в","с","у","на","по","не"]);
export const helpWords=(query:string)=>query.toLowerCase().replace(/ё/g,"е").match(/[\p{L}\p{N}]+/gu)?.filter(w=>!stop.has(w)&&w.length>1).slice(0,20)??[];
const intents:[RegExp,string][]=[
  [/перв.{0,20}(день|нач|раб)|начать|старт/,"Быстрый старт"],
  [/добав.{0,15}товар|карточк|поменя.{0,12}цен|измен.{0,12}цен|артикул|штрихкод/,"Товары"],
  [/создат.{0,15}(магазин|склад)|добав.{0,15}(магазин|склад)/,"Магазины и склады"],
  [/поставщик/,"Поставщики"],
  [/привезли|приня.{0,8}товар|сколько.{0,12}остал|товар.{0,14}на полке|приход|в пути|резерв|физическ|партия|годност|испорт|доступно/,"Склады и остатки"],
  [/вернут|возврат|продаж/,"Продажи и возвраты"],
  [/прибыл|маржа|себестоим/,"Аналитика"],
  [/excel|книг|xlsx|таблиц/,"Excel"],
  [/копи|восстанов|активац|лиценз|прав|мест.{0,20}(диск)?/,"Настройки, копии и защита"],
  [/заказ|закуп|бюджет|moq/,"Закупки"],
  [/прайс|цен.{0,15}прайс/,"Прайс-листы"],
  [/сеанс|sftsession/,"Умные перемещения"],
  [/сопостав.{0,20}(столб|колон|файл)|двух файлов/,"Конструктор переноса"],
  [/отчет|отчёт/,"Отчёты"],
  [/накладн|напечат|этикет/,"Документы"],
  [/расписан|автоматизац/,"Автоматизация"],
  [/telegram|телеграм|подключ|интеграц/,"Интеграции"],
  [/помощник|модел|\bai\b/,"AI-помощник"],
  [/не нажим|кнопка|ошиб|сбой/,"Если что-то не получается"],
  [/взял.{0,15}остат|откуда.{0,20}остат|требу.{0,20}вним|сравн.{0,20}бюдж|качеств.{0,20}каталог|связ.{0,10}товар/,"Ежедневная проверка и связанные данные"],
];
const normalize=(s:string)=>s.toLowerCase().replace(/ё/g,"е");
export type HelpSearchResult={section:Section;score:number;snippet:string};
/** Local article ranking; a matching article is never presented as a diagnosis. */
export function searchGuide(book:Guide,query:string):HelpSearchResult[] {
  if(!query.trim()||query.length>300)return [];
  const words=helpWords(query), normalized=normalize(query);
  if(!words.length)return [];
  return book.sections.map(section=>{
    const title=normalize(section.title),text=normalize(section.text);
    let score=0;
    for(const word of words){const stem=word.length>5?word.slice(0,-2):word; if(title.includes(stem))score+=12;if(text.includes(stem))score+=2;}
    for(const [pattern,target] of intents) if(pattern.test(normalized) && (section.title===target || text.includes(normalize(target))))score+=section.title===target?24:4;
    const index=words.map(w=>text.indexOf(w)).filter(n=>n>=0).sort((a,b)=>a-b)[0]??0;
    const start=Math.max(0,index-50);
    return {section,score,snippet:(start?"…":"")+section.text.slice(start,start+220)+(section.text.length>start+220?"…":"")};
  }).filter(r=>r.score>0).sort((a,b)=>b.score-a.score||a.section.title.localeCompare(b.section.title));
}
