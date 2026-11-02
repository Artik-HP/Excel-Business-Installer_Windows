import { HelpSelect } from "./HoverHelp";
import { HelpButton } from "./HoverHelp";
import { useState } from "react";
import type {
  TradePlan,
  TradeView,
  TradeTransferPreview,
  TradeTransferBatch,
  TradeTransferGroup,
} from "../shared/trading";
import { can } from "../shared/permissions";
import { Field, useUI, localizedMessage } from "./ui";

function Group({ group }: { group: TradeTransferGroup }) {
  const { t, quantity } = useUI();
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary data-help-id="TradeLedger.001">
        {group.from} → {group.to} · {t("tradeLedgerLines")}:{" "}
        {group.lines.length}
        {group.id ? ` · ${group.id}` : ""}
      </summary>
      {open ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>SKU</th>
                <th>{t("tf_name")}</th>
                <th>{t("quantity")}</th>
                <th>{t("tradeLedgerAvailable")}</th>
              </tr>
            </thead>
            <tbody>
              {group.lines.map((line) => (
                <tr key={line.product}>
                  <td>{line.sku}</td>
                  <td>{line.name}</td>
                  <td>
                    {quantity(line.qty)} {line.unit}
                  </td>
                  <td>
                    {quantity(line.available)} {line.unit}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </details>
  );
}

/** Only explicit events dispatch writes. Results are tagged to user/mode/plan. */
export function TradeLedger({
  view,
  plan,
  run,
  disabled,
}: {
  view: TradeView | null;
  plan: TradePlan | null;
  run: (fn: () => Promise<unknown>) => void;
  disabled: boolean;
}) {
  const { t, act, confirm, data, session, refresh } = useUI();
  const identity = JSON.stringify([
    session.protected,
    session.user?.id,
    data.demo,
  ]);
  const allowed =
    !session.protected ||
    Boolean(
      session.user &&
      can(session.user.role, "data") &&
      can(session.user.role, "stock"),
    );
  const [bindings, setBindings] = useState<Record<string, string>>({});
  const [previewState, setPreview] = useState<{
    key: string;
    value: TradeTransferPreview;
  } | null>(null);
  const [batchState, setBatches] = useState<{
    identity: string;
    items: TradeTransferBatch[];
  } | null>(null);
  const labels = [
    ...new Set(plan?.lines.flatMap((line) => [line.from, line.to]) ?? []),
  ].sort();
  const stores = labels.map((label) => ({
    label,
    store:
      (Object.hasOwn(bindings, label) ? bindings[label] : undefined) ??
      (data.stores.filter((store) => store.active && store.name === label)
        .length === 1
        ? data.stores.find((store) => store.active && store.name === label)!.id
        : ""),
  }));
  const key = JSON.stringify([
    identity,
    view?.session,
    view?.revision,
    plan?.id,
    stores,
  ]);
  const preview = previewState?.key === key ? previewState.value : null;
  const batches = batchState?.identity === identity ? batchState.items : [];
  const load = async () => {
    const owner = identity;
    const items = await act<TradeTransferBatch[]>("tradeTransferList", {});
    setBatches({ identity: owner, items });
  };
  if (!allowed) return null;
  return (
    <details data-testid="trade-ledger">
      <summary data-help-id="TradeLedger.002">{t("tradeLedgerTitle")}</summary>
      <p>{t("tradeLedgerHint")}</p>
      {view && plan?.lines.length ? (
        <>
          <div className="trade-grid">
            {stores.map((binding) => (
              <Field
                key={binding.label}
                label={`${t("tradeLedgerStore")} «${binding.label}»`}
              >
                <HelpSelect data-help-disabled-reason={(disabled) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="TradeLedger.003"
                  value={binding.store}
                  disabled={disabled}
                  onChange={(event) =>
                    setBindings((previous) => ({
                      ...previous,
                      [binding.label]: event.target.value,
                    }))
                  }
                >
                  <option value="">—</option>
                  {data.stores
                    .filter((store) => store.active)
                    .map((store) => (
                      <option key={store.id} value={store.id}>
                        {store.name}
                      </option>
                    ))}
                </HelpSelect>
              </Field>
            ))}
          </div>
          <HelpButton data-help-disabled-reason={(disabled) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : (stores.some((x) => !x.store)) ? "Сначала выберите необходимые данные, позиции, файл или точки для этой операции." : ""} data-help-id="TradeLedger.004"
            disabled={disabled || stores.some((x) => !x.store)}
            onClick={() =>
              run(async () => {
                const value = await act<TradeTransferPreview>(
                  "tradeTransferPreview",
                  { session: view.session, plan: plan.id, stores },
                );
                setPreview({ key, value });
              })
            }
          >
            {t("tradeLedgerPreview")}
          </HelpButton>
        </>
      ) : null}
      {preview ? (
        <section data-testid="trade-ledger-preview">
          <p>{t("tradeLedgerPreviewNote")}</p>
          {preview.warnings.map((warning) => (
            <p className="notice" key={warning}>
              {localizedMessage(warning)}
            </p>
          ))}
          {preview.groups.map((group) => (
            <Group key={`${group.store}:${group.target}`} group={group} />
          ))}
          <HelpButton data-help-disabled-reason={(disabled) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="TradeLedger.005"
            disabled={disabled}
            onClick={() =>
              run(async () => {
                if (
                  !view ||
                  !plan ||
                  !(await confirm(t("tradeLedgerCreateConfirm")))
                )
                  return;
                await act("tradeTransferCreate", {
                  session: view.session,
                  plan: plan.id,
                  stores,
                  hash: preview.hash,
                  confirm: true,
                });
                await load();
              })
            }
          >
            {t("tradeLedgerCreate")}
          </HelpButton>
        </section>
      ) : null}
      <HelpButton data-help-disabled-reason={(disabled) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="TradeLedger.006" disabled={disabled} onClick={() => run(load)}>
        {t("tradeLedgerList")}
      </HelpButton>
      {!batches.length && batchState?.identity === identity ? (
        <p>{t("tradeLedgerEmpty")}</p>
      ) : (
        batches.map((batch) => (
          <details key={batch.id} data-testid="trade-ledger-batch">
            <summary data-help-id="TradeLedger.007">
              {t(
                batch.status === "draft"
                  ? "tradeLedgerDraft"
                  : batch.status === "posted"
                    ? "tradeLedgerPosted"
                    : "tradeLedgerCancelled",
              )}{" "}
              · {batch.created} · {batch.id}
            </summary>
            {batch.groups.map((group) => (
              <Group key={group.id} group={group} />
            ))}
            {batch.status === "draft" ? (
              <div className="toolbar">
                <HelpButton data-help-disabled-reason={(disabled) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="TradeLedger.008"
                  disabled={disabled}
                  onClick={() =>
                    run(async () => {
                      if (!(await confirm(t("tradeLedgerPostConfirm")))) return;
                      await act("tradeTransferPost", {
                        id: batch.id,
                        confirm: true,
                      });
                      await load();
                      await refresh();
                    })
                  }
                >
                  {t("tradeLedgerPost")}
                </HelpButton>
                <HelpButton data-help-disabled-reason={(disabled) ? "Условия доступности этой формы ещё не выполнены; проверьте выбранные данные и обязательные поля." : ""} data-help-id="TradeLedger.009"
                  disabled={disabled}
                  onClick={() =>
                    run(async () => {
                      if (!(await confirm(t("tradeLedgerCancelConfirm"))))
                        return;
                      await act("tradeTransferCancel", {
                        id: batch.id,
                        confirm: true,
                      });
                      await load();
                    })
                  }
                >
                  {t("tradeLedgerCancel")}
                </HelpButton>
              </div>
            ) : null}
          </details>
        ))
      )}
    </details>
  );
}
