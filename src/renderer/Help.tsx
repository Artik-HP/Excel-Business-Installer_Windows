import { Fragment, useMemo, useState } from "react";
import guideSource from "../../docs/USER_GUIDE_RU.md?raw";
import { parseGuide, sectionMatches, type Block, type Inline } from "./markdown";
import { useUI } from "./ui";

// Раздел «Справка»: подробная инструкция (docs/USER_GUIDE_RU.md) внутри программы — работает без интернета. Текст
// превращается в данные разборщиком markdown.ts и рисуется элементами React: в окно он не попадает как разметка.
// Оглавление — не тег <nav>: так в окне по-прежнему один «nav» — меню разделов.
const guide = parseGuide(guideSource);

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
          <a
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

export function HelpPage() {
  const { t } = useUI();
  const [query, setQuery] = useState("");
  const sections = useMemo(
    () => (query.trim() ? guide.sections.filter((section) => sectionMatches(section, query)) : guide.sections),
    [query],
  );
  const searching = query.trim() !== "";
  const lang = document.documentElement.lang;
  return (
    <div className="help-page">
      <div className="help-side">
        <input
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
                <a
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
        {!searching && <Blocks blocks={guide.intro} />}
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
          <button onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>{t("gdHelpTop")}</button>
        </p>
      </article>
    </div>
  );
}
