import { GuidedInput } from "./guidance";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import guideSource from "../../docs/USER_GUIDE_RU.md?raw";
import manualSource from "../../docs/USER_MANUAL_RU.md?raw";
import { parseGuide, type Block, type Inline } from "./markdown";
import { helpTopics, type HelpId } from "./guidance-data";
import { searchGuide,helpWords } from "./help-search";
import { errorText, useUI } from "./ui";
import { LessonList, useGuidance } from "./guidance";

// Раздел «Справка»: подробная инструкция (docs/USER_GUIDE_RU.md) внутри программы — работает без интернета. Текст
// превращается в данные разборщиком markdown.ts и рисуется элементами React: в окно он не попадает как разметка.
// Оглавление — не тег <nav>: так в окне по-прежнему один «nav» — меню разделов.
const guide = parseGuide(guideSource);
const manual = parseGuide(manualSource);

function goTo(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function Inlines({ parts }: { parts: Inline[] }) {
  return (
    <>
      {parts.map((part, i) =>
        part.kind === "text" ? (
          <Fragment key={i}>{part.text}</Fragment>
        ) : part.kind === "bold" ? (
          <strong key={i}>{part.text}</strong>
        ) : part.kind === "code" ? (
          <code key={i}>{part.text}</code>
        ) : (
          <a data-help-id="Help.001"
            key={i}
            href={`#${part.id}`}
            onClick={(e) => {
              e.preventDefault();
              goTo(part.id);
            }}
          >
            {part.text}
          </a>
        ),
      )}
    </>
  );
}

function Blocks({ blocks }: { blocks: Block[] }) {
  return (
    <>
      {blocks.map((block, i) => (
        <BlockView key={i} block={block} />
      ))}
    </>
  );
}

function BlockView({ block }: { block: Block }) {
  switch (block.kind) {
    case "heading": {
      const Tag = `h${block.level}` as "h2" | "h3" | "h4";
      return <Tag id={block.id}>{block.text}</Tag>;
    }
    case "paragraph":
      return (
        <p>
          <Inlines parts={block.inline} />
        </p>
      );
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List>
          {block.items.map((item, i) => (
            <li key={i}>
              <Inlines parts={item.inline} />
              {item.children.length > 0 && <Blocks blocks={item.children} />}
            </li>
          ))}
        </List>
      );
    }
    case "note":
      return (
        <div className={`help-note ${block.tone}`} role="note">
          <Inlines parts={block.inline} />
        </div>
      );
    case "table":
      return (
        <div className="table-wrap help-table">
          <table>
            <thead>
              <tr>
                {block.header.map((cell, i) => (
                  <th key={i} scope="col">
                    <Inlines parts={cell} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, c) => (
                    <td key={c}>
                      <Inlines parts={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    default:
      return <hr />;
  }
}

export function HelpPage({ allowed }: { allowed: readonly string[] }) {
  const { t } = useUI();
  const guidance = useGuidance();
  const [query, setQuery] = useState("");
  const [full, setFull] = useState(false);
  const [error, setError] = useState("");
  const book = full ? manual : guide;
  const results=useMemo(()=>searchGuide(book,query),[query,book]);
  const sections = useMemo(
    () => (query.trim() ? results.map(r=>r.section) : book.sections),
    [query, book,results],
  );
  const searching = query.trim() !== "";
  const lang = document.documentElement.lang;
  return (
    <>
    {!full && !searching && <section className="panel help-body" aria-label={t("gdBeginnerTitle")}>
      <h2>{t("gdBeginnerTitle")}</h2>
      {lang && lang !== "ru" && <p className="footnote">{t("gdHelpRuOnly")}</p>}
      <Blocks blocks={guide.intro} />
    </section>}
    <LessonList allowed={allowed} />
    <div className="toolbar" role="group" aria-label="Вариант справочника">
      <button data-help-id="Help.002" type="button" aria-pressed={!full} onClick={() => { setFull(false); setQuery(""); }}>Инструкция по разделам</button>
      <button data-help-id="Help.003" type="button" aria-pressed={full} onClick={() => { setFull(true); setQuery(""); }}>Полное руководство — 14 глав</button>
      <button data-help-id="Help.004" type="button" onClick={() => { setError(""); void window.storeflow.call("manualOpen").catch(e => setError(errorText(e))); }}>{guidance?.labels.offline}</button>
    </div>
    {error && <p className="error-text" role="alert">{error}</p>}
    <div className="help-page">
      <div className="help-side">
        <GuidedInput data-help-id="Help.005"
          type="search"
          data-page-search="true"
          aria-label={t("gdHelpSearch")}
          placeholder={t("gdHelpSearch")}
          value={query}
          maxLength={300}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="help-toc" role="group" aria-label={t("gdHelpToc")}>
          <p className="help-toc-title">{t("gdHelpToc")}</p>
          <ol>
            {sections.map((section) => (
              <li key={section.id}>
                <a data-help-id="Help.006"
                  href={`#${section.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    goTo(section.id);
                  }}
                >
                  {section.title}
                </a>
              </li>
            ))}
          </ol>
        </div>
      </div>
      <article className="help-body">
        {searching&&<section aria-label={t("gdHelpSearch")}>{results.length > 0 && <p role="status">{t("gdResultsCount")} {results.length}</p>}{results.map(r=><p key={r.section.id}><a data-help-topic="search" href={`#${r.section.id}`} onClick={e=>{e.preventDefault();goTo(r.section.id);}}>{r.section.title}</a><br/><SearchSnippet text={r.snippet} query={query}/></p>)}</section>}
        {(full || searching) && lang && lang !== "ru" && <p className="notice">{t("gdHelpRuOnly")}</p>}
        {full && !searching && <Blocks blocks={book.intro} />}
        {sections.map((section) => (
          // Без aria-labelledby: иначе каждая из 25 глав стала бы отдельной «областью» для программ чтения с экрана.
          <section key={section.id}>
            <h2 id={section.id}>{section.title}</h2>
            <Blocks blocks={section.blocks} />
          </section>
        ))}
        {sections.length === 0 && (
          <p className="footnote" role="status">
            {t("gdHelpNone")}
          </p>
        )}
        <p>
          <button data-help-id="Help.007" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>{t("gdHelpTop")}</button>
        </p>
      </article>
    </div>
    </>
  );
}

function SearchSnippet({text,query}:{text:string;query:string}) {
  const words=helpWords(query).map(w=>w.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"));
  if(!words.length)return <>{text}</>;
  const pattern=new RegExp(`(${words.join("|")})`,"gi");
  return <>{text.split(pattern).map((part,i)=>i%2?<mark key={i}>{part}</mark>:part)}</>;
}

/** Full offline chapter with unique DOM anchors, opened inside the existing topic dialog. */
export function TopicGuide({id}:{id:HelpId}) {
  const root=useRef<HTMLDivElement>(null);
  const prefix="context-manual-";
  const parts=(value:Inline[]):Inline[]=>value.map(p=>p.kind==="link"?{...p,id:prefix+p.id}:p);
  const transform=(items:Block[]):Block[]=>items.map(b=>{
    switch(b.kind){
      case "heading":return {...b,id:prefix+b.id};
      case "paragraph":case "note":return {...b,inline:parts(b.inline)};
      case "list":return {...b,items:b.items.map(i=>({...i,inline:parts(i.inline),children:transform(i.children)}))};
      case "table":return {...b,header:b.header.map(parts),rows:b.rows.map(r=>r.map(parts))};
      default:return b;
    }
  });
  useEffect(()=>{
    const headings=root.current?.querySelectorAll("h2,h3,h4");
    const target=Array.from(headings??[]).find(h=>h.textContent===helpTopics[id].title);
    target?.scrollIntoView({block:"start"});
  },[id]);
  return <div ref={root} className="help-body">{manual.sections.map(s=><section key={s.id}><h2 id={prefix+s.id}>{s.title}</h2><Blocks blocks={transform(s.blocks)}/></section>)}</div>;
}
