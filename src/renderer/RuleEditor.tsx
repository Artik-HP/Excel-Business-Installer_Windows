import { HelpButton } from "./HoverHelp";
import { GuidedInput } from "./guidance";
import type { CondNode, CondOp, GroupNode, RuleNode } from "../shared/rules";
import { condOps } from "../shared/rules";
import { tradeOps } from "../shared/trading";
import type { Key } from "./i18n";
import { useUI } from "./ui";
import { FieldHint, HelpTooltip } from "./guidance";

// Редактор правил отбора строк: условия, группы И/ИЛИ, инверсия НЕ, вложенность до 5 уровней.
const withValue: CondOp[] = [
  "eq",
  "ne",
  "gt",
  "gte",
  "lt",
  "lte",
  "between",
  "contains",
  "notContains",
  "startsWith",
  "endsWith",
  "regex",
  "in",
  "notIn",
  "dateBetween",
  "dateBefore",
  "dateAfter",
];
const comparable: CondOp[] = ["eq", "ne", "gt", "gte", "lt", "lte"];
const twoValues: CondOp[] = ["between", "dateBetween"];
const textual: CondOp[] = [
  "eq",
  "ne",
  "contains",
  "notContains",
  "startsWith",
  "endsWith",
  "in",
];
const wordList: CondOp[] = [
  "contains",
  "notContains",
  "startsWith",
  "endsWith",
  "in",
];

export const emptyGroup = (): GroupNode => ({
  type: "group",
  op: "and",
  rules: [],
});
const newCond = (field: string): CondNode => ({
  type: "cond",
  field,
  op: "eq",
  value: "",
});

function Select({
  value,
  onChange,
  children,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
  label: string;
}) {
  return (
    <select data-help-id="RuleEditor.001"
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {children}
    </select>
  );
}

function ConditionEditor({
  node,
  extended,
  headers,
  otherHeaders,
  onChange,
  onRemove,
}: {
  node: CondNode;
  extended?: boolean;
  headers: string[];
  otherHeaders?: string[];
  onChange: (node: CondNode) => void;
  onRemove: () => void;
}) {
  const { t } = useUI();
  const patch = (p: Partial<CondNode>) => onChange({ ...node, ...p });
  const usesColumn = node.valueField !== undefined;
  const setOp = (op: CondOp) => {
    const next: CondNode = { ...node, op };
    if (!comparable.includes(op)) delete next.valueField;
    if (op === "inOther" || op === "notInOther" || op === "changed")
      next.other = "target";
    onChange(next);
  };
  return (
    <div className="rule-cond">
      <Select
        label={t("f_column")}
        value={node.field}
        onChange={(field) => patch({ field })}
      >
        {headers.map((h) => (
          <option key={h}>{h}</option>
        ))}
      </Select>
      <Select
        label={t("f_mode")}
        value={node.op}
        onChange={(v) => setOp(v as CondOp)}
      >
        {condOps.filter(op => extended ? !["changed", "inOther", "notInOther"].includes(op) : !(tradeOps as readonly string[]).includes(op)).map((op) => (
          <option key={op} value={op}>
            {t(`c_${op}` as Key)}
          </option>
        ))}
      </Select>
      {withValue.includes(node.op) &&
        (usesColumn ? (
          <Select
            label={t("ruleCompareColumn")}
            value={node.valueField ?? ""}
            onChange={(valueField) => patch({ valueField })}
          >
            {headers.map((h) => (
              <option key={h}>{h}</option>
            ))}
          </Select>
        ) : (
          <>
            <GuidedInput data-help-id="RuleEditor.002"
              aria-label={t("f_value")}
              placeholder={
                wordList.includes(node.op) ? t("ruleWordsHint") : t("f_value")
              }
              value={node.value ?? ""}
              onChange={(e) => patch({ value: e.target.value })}
            />
            {twoValues.includes(node.op) && (
              <GuidedInput data-help-id="RuleEditor.003"
                aria-label={t("f_to")}
                placeholder={t("f_to")}
                value={node.value2 ?? ""}
                onChange={(e) => patch({ value2: e.target.value })}
              />
            )}
          </>
        ))}
      {comparable.includes(node.op) && (
        <label className="inline-check">
          <GuidedInput data-help-id="RuleEditor.004"
            type="checkbox"
            checked={usesColumn}
            onChange={(e) =>
              e.target.checked
                ? patch({ valueField: headers[0] ?? "", value: undefined })
                : patch({ valueField: undefined, value: "" })
            }
          />
          {t("ruleCompareColumn")}
        </label>
      )}
      {(node.op === "inOther" ||
        node.op === "notInOther" ||
        node.op === "changed") && (
        <>
          <Select
            label={t("ruleOtherTable")}
            value={node.otherField ?? ""}
            onChange={(otherField) => patch({ otherField, other: "target" })}
          >
            <option value="">—</option>
            {(otherHeaders ?? []).map((h) => (
              <option key={h}>{h}</option>
            ))}
          </Select>
          {node.op === "changed" && (
            <>
              <Select
                label={t("ruleKeyHere")}
                value={node.keyField ?? ""}
                onChange={(keyField) => patch({ keyField })}
              >
                <option value="">—</option>
                {headers.map((h) => (
                  <option key={h}>{h}</option>
                ))}
              </Select>
              <Select
                label={t("ruleKeyThere")}
                value={node.otherKey ?? ""}
                onChange={(otherKey) => patch({ otherKey })}
              >
                <option value="">—</option>
                {(otherHeaders ?? []).map((h) => (
                  <option key={h}>{h}</option>
                ))}
              </Select>
            </>
          )}
        </>
      )}
      {textual.includes(node.op) && (
        <label className="inline-check">
          <GuidedInput data-help-id="RuleEditor.005"
            type="checkbox"
            checked={!!node.matchCase}
            onChange={(e) => patch({ matchCase: e.target.checked })}
          />
          {t("f_matchCase")}
        </label>
      )}
      <label className="inline-check">
        <GuidedInput data-help-id="RuleEditor.006"
          type="checkbox"
          checked={!!node.not}
          onChange={(e) => patch({ not: e.target.checked || undefined })}
        />
        {t("ruleNot")}
      </label>
      <button data-help-id="RuleEditor.007" type="button" onClick={onRemove}>
        {t("ruleRemove")}
      </button>
    </div>
  );
}

function GroupEditor({
  node,
  extended,
  headers,
  otherHeaders,
  depth,
  onChange,
  onRemove,
}: {
  node: GroupNode;
  extended?: boolean;
  headers: string[];
  otherHeaders?: string[];
  depth: number;
  onChange: (node: GroupNode) => void;
  onRemove?: () => void;
}) {
  const { t } = useUI();
  const setRule = (i: number, rule: RuleNode) =>
    onChange({
      ...node,
      rules: node.rules.map((r, j) => (j === i ? rule : r)),
    });
  const removeRule = (i: number) =>
    onChange({ ...node, rules: node.rules.filter((_, j) => j !== i) });
  return (
    <div className="rule-group" data-depth={depth}>
      <div className="rule-head">
        <HelpTooltip id="logic" />
        <HelpTooltip id="empty" />
        <Select
          label={t("f_mode")}
          value={node.op}
          onChange={(op) => onChange({ ...node, op: op as "and" | "or" })}
        >
          <option value="and">{t("ruleAnd")}</option>
          <option value="or">{t("ruleOr")}</option>
        </Select>
        <label className="inline-check">
          <GuidedInput data-help-id="RuleEditor.008"
            type="checkbox"
            checked={!!node.not}
            onChange={(e) =>
              onChange({ ...node, not: e.target.checked || undefined })
            }
          />
          {t("ruleNot")}
        </label>
        {onRemove && (
          <button data-help-id="RuleEditor.009" type="button" onClick={onRemove}>
            {t("ruleRemove")}
          </button>
        )}
      </div>
      <FieldHint>{node.not ? "НЕ: исключить результат этой группы. " : ""}{node.op === "and" ? "И: выполняются все условия группы." : "ИЛИ: выполняется хотя бы одно условие группы."}</FieldHint>
      {!node.rules.length && <p className="footnote">{t("ruleNone")}</p>}
      {node.rules.map((rule, i) =>
        rule.type === "group" ? (
          <GroupEditor
            extended={extended}
            key={i}
            node={rule}
            headers={headers}
            otherHeaders={otherHeaders}
            depth={depth + 1}
            onChange={(g) => setRule(i, g)}
            onRemove={() => removeRule(i)}
          />
        ) : (
          <ConditionEditor
            extended={extended}
            key={i}
            node={rule}
            headers={headers}
            otherHeaders={otherHeaders}
            onChange={(c) => setRule(i, c)}
            onRemove={() => removeRule(i)}
          />
        ),
      )}
      <div className="toolbar">
        <HelpButton data-help-disabled-reason={(!headers.length) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="RuleEditor.010"
          type="button"
          disabled={!headers.length}
          onClick={() =>
            onChange({ ...node, rules: [...node.rules, newCond(headers[0])] })
          }
        >
          {t("ruleAddCond")}
        </HelpButton>
        <HelpButton data-help-disabled-reason={(depth >= 4) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="RuleEditor.011"
          type="button"
          disabled={depth >= 4}
          onClick={() =>
            onChange({ ...node, rules: [...node.rules, emptyGroup()] })
          }
        >
          {t("ruleAddGroup")}
        </HelpButton>
      </div>
    </div>
  );
}

export function RuleEditor({
  rule,
  extended,
  headers,
  otherHeaders,
  onChange,
}: {
  rule: RuleNode;
  extended?: boolean;
  headers: string[];
  otherHeaders?: string[];
  onChange: (rule: GroupNode) => void;
}) {
  const root: GroupNode =
    rule.type === "group" ? rule : { ...emptyGroup(), rules: [rule] };
  return (
    <GroupEditor
      extended={extended}
      node={root}
      headers={headers}
      otherHeaders={otherHeaders}
      depth={0}
      onChange={onChange}
    />
  );
}
