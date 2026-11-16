import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";
import { useState } from "react";
import type { CleanOpInput, CleanOpName } from "../shared/clean";
import { cleanOpNames } from "../shared/clean";
import type { RuleNode } from "../shared/rules";
import type { Key } from "./i18n";
import { emptyGroup, RuleEditor } from "./RuleEditor";
import { useUI } from "./ui";

// Конструктор шагов очистки: список операций с формой параметров для каждой.
type Spec =
  | { name: string; kind: "columns"; label: Key; all?: boolean }
  | { name: string; kind: "column"; label: Key }
  | { name: string; kind: "text"; label: Key; placeholder?: string }
  | { name: string; kind: "number"; label: Key }
  | { name: string; kind: "bool"; label: Key }
  | { name: string; kind: "select"; label: Key; options: [string, Key][] }
  | { name: string; kind: "list"; label: Key }
  | { name: string; kind: "numlist"; label: Key }
  | { name: string; kind: "rule"; label: Key };

const onErrorOptions: [string, Key][] = [
  ["keep", "o_keepAsIs"],
  ["blank", "o_blank"],
];
const specs: Record<
  CleanOpName,
  { fields: Spec[]; initial: Record<string, unknown> }
> = {
  trim: {
    fields: [
      { name: "columns", kind: "columns", label: "f_columns", all: true },
    ],
    initial: {},
  },
  case: {
    fields: [
      { name: "columns", kind: "columns", label: "f_columns", all: true },
      {
        name: "mode",
        kind: "select",
        label: "f_mode",
        options: [
          ["upper", "o_upper"],
          ["lower", "o_lower"],
          ["title", "o_title"],
          ["sentence", "o_sentence"],
        ],
      },
    ],
    initial: { mode: "title" },
  },
  stripChars: {
    fields: [
      { name: "columns", kind: "columns", label: "f_columns", all: true },
      {
        name: "keep",
        kind: "select",
        label: "f_keep",
        options: [
          ["alnum", "o_alnum"],
          ["letters", "o_letters"],
          ["digits", "o_digits"],
          ["custom", "o_custom"],
        ],
      },
      { name: "custom", kind: "text", label: "f_custom" },
      { name: "replacement", kind: "text", label: "f_replacement" },
    ],
    initial: { keep: "alnum", replacement: "" },
  },
  removeEmptyRows: { fields: [], initial: {} },
  removeEmptyColumns: {
    fields: [{ name: "unnamedOnly", kind: "bool", label: "f_unnamedOnly" }],
    initial: {},
  },
  dedupe: {
    fields: [
      { name: "columns", kind: "columns", label: "f_columns", all: true },
      {
        name: "keep",
        kind: "select",
        label: "f_keep",
        options: [
          ["first", "o_first"],
          ["last", "o_last"],
        ],
      },
      { name: "normalize", kind: "bool", label: "f_normalize" },
    ],
    initial: { keep: "first", normalize: true },
  },
  toNumber: {
    fields: [
      { name: "columns", kind: "columns", label: "f_columns" },
      { name: "decimals", kind: "number", label: "f_decimals" },
      { name: "stripSymbols", kind: "bool", label: "f_stripSymbols" },
      {
        name: "onError",
        kind: "select",
        label: "f_onError",
        options: onErrorOptions,
      },
    ],
    initial: { columns: [], stripSymbols: true, onError: "keep" },
  },
  toDate: {
    fields: [
      { name: "columns", kind: "columns", label: "f_columns" },
      {
        name: "format",
        kind: "text",
        label: "f_format",
        placeholder: "YYYY-MM-DD",
      },
      { name: "excelSerial", kind: "bool", label: "f_excelSerial" },
      {
        name: "onError",
        kind: "select",
        label: "f_onError",
        options: onErrorOptions,
      },
    ],
    initial: { columns: [], format: "YYYY-MM-DD", onError: "keep" },
  },
  toText: {
    fields: [
      { name: "columns", kind: "columns", label: "f_columns", all: true },
    ],
    initial: {},
  },
  padLeft: {
    fields: [
      { name: "columns", kind: "columns", label: "f_columns" },
      { name: "width", kind: "number", label: "f_width" },
      { name: "char", kind: "text", label: "f_char" },
    ],
    initial: { columns: [], width: 6, char: "0" },
  },
  split: {
    fields: [
      { name: "column", kind: "column", label: "f_column" },
      {
        name: "mode",
        kind: "select",
        label: "f_mode",
        options: [
          ["delimiter", "o_delimiter"],
          ["regex", "o_regex"],
          ["width", "o_width"],
        ],
      },
      { name: "delimiter", kind: "text", label: "f_delimiter" },
      { name: "pattern", kind: "text", label: "f_pattern" },
      { name: "widths", kind: "numlist", label: "f_widths" },
      { name: "names", kind: "list", label: "f_names" },
      { name: "keepOriginal", kind: "bool", label: "f_keepOriginal" },
    ],
    initial: {
      mode: "delimiter",
      delimiter: ";",
      names: ["Часть 1", "Часть 2"],
    },
  },
  merge: {
    fields: [
      { name: "columns", kind: "columns", label: "f_columns" },
      { name: "separator", kind: "text", label: "f_separator" },
      { name: "name", kind: "text", label: "f_name" },
      { name: "skipEmpty", kind: "bool", label: "f_skipEmpty" },
      { name: "keepOriginal", kind: "bool", label: "f_keepOriginal" },
    ],
    initial: {
      columns: [],
      separator: " ",
      name: "Объединённый",
      skipEmpty: true,
    },
  },
  compute: {
    fields: [
      { name: "name", kind: "text", label: "f_name" },
      { name: "expression", kind: "text", label: "f_expression" },
      { name: "replace", kind: "bool", label: "f_replace" },
    ],
    initial: { name: "Новый столбец", expression: "" },
  },
  fill: {
    fields: [
      { name: "columns", kind: "columns", label: "f_columns" },
      {
        name: "mode",
        kind: "select",
        label: "f_mode",
        options: [
          ["down", "o_down"],
          ["mean", "o_mean"],
          ["median", "o_median"],
          ["mode", "o_modeFreq"],
          ["value", "o_constant"],
        ],
      },
      { name: "value", kind: "text", label: "f_value" },
    ],
    initial: { columns: [], mode: "down" },
  },
  renameColumn: {
    fields: [
      { name: "from", kind: "column", label: "f_from" },
      { name: "to", kind: "text", label: "f_to" },
    ],
    initial: { to: "" },
  },
  deleteColumns: {
    fields: [{ name: "columns", kind: "columns", label: "f_columns" }],
    initial: { columns: [] },
  },
  moveColumn: {
    fields: [
      { name: "column", kind: "column", label: "f_column" },
      { name: "to", kind: "number", label: "f_position" },
    ],
    initial: { to: 0 },
  },
  replace: {
    fields: [
      { name: "columns", kind: "columns", label: "f_columns", all: true },
      { name: "find", kind: "text", label: "f_find" },
      { name: "replaceWith", kind: "text", label: "f_replaceWith" },
      { name: "regex", kind: "bool", label: "f_regex" },
      { name: "matchCase", kind: "bool", label: "f_matchCase" },
    ],
    initial: { find: "", replaceWith: "" },
  },
  filter: {
    fields: [
      {
        name: "mode",
        kind: "select",
        label: "f_ruleMode",
        options: [
          ["keep", "o_keepRows"],
          ["remove", "o_removeRows"],
        ],
      },
      { name: "rule", kind: "rule", label: "f_rule" },
    ],
    initial: { mode: "keep" },
  },
  sort: {
    fields: [
      { name: "column", kind: "column", label: "f_column" },
      {
        name: "direction",
        kind: "select",
        label: "f_direction",
        options: [
          ["asc", "o_asc"],
          ["desc", "o_desc"],
        ],
      },
      {
        name: "kind",
        kind: "select",
        label: "f_kind",
        options: [
          ["auto", "o_auto"],
          ["number", "o_number"],
          ["date", "o_date"],
          ["text", "o_text"],
        ],
      },
    ],
    initial: { direction: "asc", kind: "auto" },
  },
};

/** Какие поля показывать для операций с зависимыми параметрами. */
function visible(op: Record<string, unknown>, f: Spec): boolean {
  if (op.op === "stripChars")
    return f.name !== "custom" || op.keep === "custom";
  if (op.op === "split") {
    if (f.name === "delimiter") return op.mode === "delimiter";
    if (f.name === "pattern") return op.mode === "regex";
    if (f.name === "widths") return op.mode === "width";
  }
  if (op.op === "fill" && f.name === "value") return op.mode === "value";
  return true;
}

export function OpBuilder({
  headers,
  ops,
  onChange,
}: {
  headers: string[];
  ops: CleanOpInput[];
  onChange: (ops: CleanOpInput[]) => void;
}) {
  const { t } = useUI();
  const [next, setNext] = useState<CleanOpName>("trim");
  const firstColumn = headers[0] ?? "";
  const make = (op: CleanOpName): CleanOpInput => {
    const base = { op, ...specs[op].initial } as Record<string, unknown>;
    // столбцовые поля по умолчанию указывают на первый столбец, чтобы шаг сразу был корректным
    for (const f of specs[op].fields)
      if (f.kind === "column" && base[f.name] === undefined)
        base[f.name] = firstColumn;
    if (op === "filter") base.rule = emptyGroup();
    if (op === "split") base.names = [t("opPart1"), t("opPart2")];
    if (op === "merge") base.name = t("opMerged");
    if (op === "compute") base.name = t("opNewColumn");
    return base as unknown as CleanOpInput;
  };
  const set = (i: number, patch: Record<string, unknown>) =>
    onChange(
      ops.map((o, j) => (j === i ? ({ ...o, ...patch } as CleanOpInput) : o)),
    );
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= ops.length) return;
    const copy = ops.slice();
    [copy[i], copy[j]] = [copy[j], copy[i]];
    onChange(copy);
  };
  return (
    <div className="op-builder">
      <div className="toolbar">
        <select data-help-id="OpBuilder.001"
          aria-label={t("dtAddStep")}
          value={next}
          onChange={(e) => setNext(e.target.value as CleanOpName)}
        >
          {cleanOpNames.map((n) => (
            <option key={n} value={n}>
              {t(`op_${n}` as Key)}
            </option>
          ))}
        </select>
        <button data-help-id="OpBuilder.002"
          type="button"
          className="primary"
          onClick={() => onChange([...ops, make(next)])}
        >
          {t("dtAddStep")}
        </button>
      </div>
      {!ops.length && <p className="footnote">{t("dtNoSteps")}</p>}
      {ops.map((raw, i) => {
        const op = raw as unknown as Record<string, unknown>;
        const spec = specs[raw.op];
        return (
          <section className="op-card panel" key={i}>
            <div className="panel-heading">
              <h3>
                {i + 1}. {t(`op_${raw.op}` as Key)}
              </h3>
              <span className="row-actions">
                <HelpButton data-help-disabled-reason={(i === 0) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="OpBuilder.003"
                  type="button"
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                  aria-label={t("dtMoveUp")}
                >
                  ↑
                </HelpButton>
                <HelpButton data-help-disabled-reason={(i === ops.length - 1) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="OpBuilder.004"
                  type="button"
                  disabled={i === ops.length - 1}
                  onClick={() => move(i, 1)}
                  aria-label={t("dtMoveDown")}
                >
                  ↓
                </HelpButton>
                <button data-help-id="OpBuilder.005"
                  type="button"
                  onClick={() => onChange(ops.filter((_, j) => j !== i))}
                >
                  {t("dtRemoveStep")}
                </button>
              </span>
            </div>
            <div className="form-grid">
              {spec.fields
                .filter((f) => visible(op, f))
                .map((f) => {
                  const value = op[f.name];
                  switch (f.kind) {
                    case "columns": {
                      const selected = (value as string[] | undefined) ?? [];
                      return (
                        <fieldset className="checks" key={f.name}>
                          <legend>
                            {t(f.label)}
                            {f.all && !selected.length
                              ? ` — ${t("dtAllColumns")}`
                              : ""}
                          </legend>
                          {headers.map((h) => (
                            <label key={h} className="inline-check">
                              <GuidedInput data-help-id="OpBuilder.006"
                                type="checkbox"
                                checked={selected.includes(h)}
                                onChange={(e) => {
                                  const list = e.target.checked
                                    ? [...selected, h]
                                    : selected.filter((x) => x !== h);
                                  set(i, {
                                    [f.name]:
                                      f.all && !list.length ? undefined : list,
                                  });
                                }}
                              />
                              {h}
                            </label>
                          ))}
                        </fieldset>
                      );
                    }
                    case "column":
                      return (
                        <label className="field" key={f.name}>
                          <span>{t(f.label)}</span>
                          <select data-help-key={f.label} data-help-id="OpBuilder.007"
                            aria-label={t(f.label)}
                            value={(value as string) ?? ""}
                            onChange={(e) =>
                              set(i, { [f.name]: e.target.value })
                            }
                          >
                            {headers.map((h) => (
                              <option key={h}>{h}</option>
                            ))}
                          </select>
                        </label>
                      );
                    case "select":
                      return (
                        <label className="field" key={f.name}>
                          <span>{t(f.label)}</span>
                          <select data-help-key={f.label} data-help-id="OpBuilder.008"
                            aria-label={t(f.label)}
                            value={(value as string) ?? f.options[0][0]}
                            onChange={(e) =>
                              set(i, { [f.name]: e.target.value })
                            }
                          >
                            {f.options.map(([v, k]) => (
                              <option key={v} value={v}>
                                {t(k)}
                              </option>
                            ))}
                          </select>
                        </label>
                      );
                    case "bool":
                      return (
                        <label className="inline-check" key={f.name}>
                          <GuidedInput data-help-key={f.label} data-help-id="OpBuilder.009"
                            type="checkbox"
                            checked={!!value}
                            onChange={(e) =>
                              set(i, { [f.name]: e.target.checked })
                            }
                          />
                          {t(f.label)}
                        </label>
                      );
                    case "number":
                      return (
                        <label className="field" key={f.name}>
                          <span>{t(f.label)}</span>
                          <GuidedInput data-help-key={f.label} data-help-id="OpBuilder.010"
                            aria-label={t(f.label)}
                            type="number"
                            placeholder="Например: 1"
                            value={value === undefined ? "" : String(value)}
                            onChange={(e) =>
                              set(i, {
                                [f.name]:
                                  e.target.value === ""
                                    ? undefined
                                    : Number(e.target.value),
                              })
                            }
                          />
                        </label>
                      );
                    case "list":
                    case "numlist":
                      return (
                        <label className="field" key={f.name}>
                          <span>{t(f.label)}</span>
                          <GuidedInput data-help-key={f.label} data-help-id="OpBuilder.011"
                            aria-label={t(f.label)}
                            value={Array.isArray(value) ? value.join(", ") : ""}
                            placeholder={f.kind === "numlist" ? "Например: 1, 2, 3" : "Значения через запятую"}
                            onChange={(e) => {
                              const parts = e.target.value
                                .split(",")
                                .map((s) => s.trim());
                              set(i, {
                                [f.name]:
                                  f.kind === "numlist"
                                    ? parts.filter(Boolean).map(Number)
                                    : parts.filter(Boolean),
                              });
                            }}
                          />
                        </label>
                      );
                    case "rule":
                      return (
                        <div className="field wide" key={f.name}>
                          <span>{t(f.label)}</span>
                          <RuleEditor
                            rule={(value as RuleNode) ?? emptyGroup()}
                            headers={headers}
                            onChange={(rule) => set(i, { [f.name]: rule })}
                          />
                        </div>
                      );
                    default:
                      return (
                        <label className="field" key={f.name}>
                          <span>{t(f.label)}</span>
                          <GuidedInput data-help-key={f.label} data-help-id="OpBuilder.012"
                            aria-label={t(f.label)}
                            placeholder={
                              f.kind === "text" ? f.placeholder : undefined
                            }
                            value={(value as string | undefined) ?? ""}
                            onChange={(e) =>
                              set(i, { [f.name]: e.target.value })
                            }
                          />
                        </label>
                      );
                  }
                })}
            </div>
            {raw.op === "compute" && (
              <p className="footnote">{t("dtExprHint")}</p>
            )}
          </section>
        );
      })}
    </div>
  );
}
