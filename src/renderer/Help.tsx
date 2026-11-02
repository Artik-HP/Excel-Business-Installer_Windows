import { GuidedInput } from "./guidance";
import { Fragment, useMemo, useState } from "react";
import guideSource from "../../docs/USER_GUIDE_RU.md?raw";
import manualSource from "../../docs/USER_MANUAL_RU.md?raw";
import { parseGuide, sectionMatches, type Block, type Inline } from "./markdown";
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
  const sections = useMemo(
    () => (query.trim() ? book.sections.filter((section) => sectionMatches(section, query)) : book.sections),
    [query, book],
  );
  const searching = query.trim() !== "";
  const lang = document.documentElement.lang;
  return (
    <>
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
        {lang && lang !== "ru" && <p className="notice">{t("gdHelpRuOnly")}</p>}
        {!searching && <Blocks blocks={book.intro} />}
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
