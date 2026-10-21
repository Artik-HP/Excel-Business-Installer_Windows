import { useEffect, useState } from "react";
import type {
  ConnectionInfo,
  RemoteInfo,
  SyncProfile,
  SyncRunResult,
} from "../shared/connections";
import { Field, Table, useUI, errorText, localizedMessage } from "./ui";
const empty = {
  name: "",
  provider: "googleSheets" as const,
  clientId: "",
  tenant: "common",
  baseUrl: "",
};
export function ConnectionsPanel() {
  const { t, act, busy, confirm } = useUI();
  const [items, setItems] = useState<ConnectionInfo[]>([]);
  const [adapters, setAdapters] = useState<string[]>(["rest"]);
  const [profiles, setProfiles] = useState<SyncProfile[]>([]);
  const [direction, setDirection] = useState<"download" | "upload">("download");
  const [config, setConfig] = useState<
    Omit<ConnectionInfo, "connected" | "hasSecret" | "lastError" | "id"> & {
      id?: string;
    }
  >(empty);
  const [secret, setSecret] = useState("");
  const [resource, setResource] = useState("");
  const [range, setRange] = useState("Sheet1!A1:GR50001");
  const [rows, setRows] = useState<RemoteInfo[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const reload = async () => {
    const list = await window.storeflow.call<{
      items: ConnectionInfo[];
      adapters: string[];
    }>("connectionList", {});
    setItems(list.items);
    setAdapters(list.adapters);
    setProfiles(
      await window.storeflow.call<SyncProfile[]>("connectionSyncList", {}),
    );
  };
  useEffect(() => {
    let live = true;
    void window.storeflow
      .call<{ items: ConnectionInfo[]; adapters: string[] }>(
        "connectionList",
        {},
      )
      .then((r) => {
        if (live) {
          setItems(r.items);
          setAdapters(r.adapters);
        }
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    let live = true;
    void window.storeflow
      .call<SyncProfile[]>("connectionSyncList", {})
      .then((rows) => {
        if (live) setProfiles(rows);
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, []);
  const run = async (fn: () => Promise<unknown>) => {
    setError("");
    setMessage("");
    setWorking(true);
    try {
      const result = await fn();
      const warning = (result as SyncRunResult | undefined)?.warning;
      if (warning) {
        // A successful transfer with failed history is not a failed transfer. Reload may fail for the same reason.
        try { await reload(); } catch { /* Keep the more precise completed-transfer warning. */ }
        setMessage(localizedMessage(warning));
        return;
      }
      await reload();
      setMessage(t("cxDone"));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setWorking(false);
    }
  };
  const disabled = busy || working;
  const current = items.find((v) => v.id === config.id);
  return (
    <section className="panel">
      <h2>{t("cxTitle")}</h2>
      <p className="footnote">{t("cxHelp")}</p>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      <Field label={t("cxTitle")}>
        <select
          disabled={disabled}
          value={config.id ?? ""}
          onChange={(e) => {
            const item = items.find((v) => v.id === e.target.value);
            setConfig(item ?? empty);
            setSecret("");
            setRows([]);
            setMessage("");
            setError("");
          }}
        >
          <option value="">{t("cxNew")}</option>
          {items.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name} · {v.connected ? t("cxConnected") : t("cxDisconnected")}
            </option>
          ))}
        </select>
      </Field>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            const saved = await act<ConnectionInfo>("connectionSave", config);
            setConfig(saved);
          });
        }}
      >
        <div className="form-grid">
          <Field label={t("cxName")}>
            <input
              required
              maxLength={150}
              value={config.name}
              onChange={(e) => setConfig({ ...config, name: e.target.value })}
            />
          </Field>
          <Field label={t("cxKind")}>
            <select
              value={config.provider}
              onChange={(e) =>
                setConfig({
                  ...config,
                  provider: e.target.value as ConnectionInfo["provider"],
                })
              }
            >
              <option value="googleSheets">Google Sheets</option>
              <option value="oneDrive">OneDrive / Microsoft Graph</option>
              <option value="rest">REST / CRM / POS</option>
            </select>
          </Field>
          {config.provider === "rest" ? (
            <Field label={t("cxBase")}>
              <input
                required
                value={config.baseUrl}
                onChange={(e) =>
                  setConfig({ ...config, baseUrl: e.target.value })
                }
              />
            </Field>
          ) : (
            <Field label={t("cxClient")}>
              <input
                required
                value={config.clientId}
                onChange={(e) =>
                  setConfig({ ...config, clientId: e.target.value })
                }
              />
            </Field>
          )}
          {config.provider === "rest" && (
            <Field label={t("cxAdapter")}>
              <select
                value={config.adapter ?? "rest"}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    adapter:
                      e.target.value === "rest" ? undefined : e.target.value,
                  })
                }
              >
                {adapters.map((id) => (
                  <option key={id} value={id}>
                    {id === "rest" ? "REST" : id}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {config.provider === "oneDrive" && (
            <Field label={t("cxTenant")}>
              <input
                value={config.tenant}
                onChange={(e) =>
                  setConfig({ ...config, tenant: e.target.value })
                }
              />
            </Field>
          )}
        </div>
        <button className="primary" disabled={disabled}>
          {t("save")}
        </button>
      </form>
      {config.id && (
        <>
          <p>
            {current?.connected ? t("cxConnected") : t("cxDisconnected")}
            {current?.lastError ? " · " + current.lastError : ""}
          </p>
          <Field label={t("cxSecret")}>
            <input
              type="password"
              autoComplete="new-password"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
          </Field>
          <div className="toolbar">
            <button
              disabled={disabled}
              onClick={() =>
                void run(async () => {
                  await act("connectionSecret", {
                    id: config.id,
                    value: secret,
                  });
                  setSecret("");
                })
              }
            >
              {t("cxSecretSave")}
            </button>
            {config.provider !== "rest" && (
              <button
                disabled={disabled}
                onClick={() =>
                  void run(() => act("connectionAuthorize", { id: config.id }))
                }
              >
                {t("cxSignIn")}
              </button>
            )}
            <button
              disabled={disabled}
              onClick={() =>
                void run(() => act("connectionDisconnect", { id: config.id }))
              }
            >
              {t("cxDisconnect")}
            </button>
          </div>
          <Field label={t("cxResource")}>
            <input
              value={resource}
              onChange={(e) => setResource(e.target.value)}
            />
          </Field>
          {config.provider === "googleSheets" && (
            <Field label={t("cxRange")}>
              <input value={range} onChange={(e) => setRange(e.target.value)} />
            </Field>
          )}
          <div className="toolbar">
            <button
              disabled={disabled}
              onClick={() =>
                void run(async () => {
                  setRows(
                    await act<RemoteInfo[]>("connectionInspect", {
                      id: config.id,
                      resource,
                      range,
                    }),
                  );
                })
              }
            >
              {t("cxInspect")}
            </button>
            {config.provider === "oneDrive" && <button disabled={disabled} onClick={()=>void run(async()=>setRows(await act<RemoteInfo[]>("connectionChanges",{id:config.id,resource,range})))}>{t("cxChanges")}</button>}
            <button
              disabled={disabled}
              onClick={() =>
                void run(() =>
                  act("connectionDownload", { id: config.id, resource, range }),
                )
              }
            >
              {t("cxDownload")}
            </button>
            <button
              disabled={disabled}
              onClick={() =>
                void run(async () => {
                  if (await confirm(t("cxUploadConfirm")))
                    await act("connectionUpload", {
                      id: config.id,
                      resource,
                      range,
                      confirm: true,
                    });
                })
              }
            >
              {t("cxUpload")}
            </button>
          </div>
          <Table
            headers={["ID", t("name"), t("cxKind")]}
            rows={rows.map((r) => [r.id, r.name, r.type])}
          />
          <h3>{t("cxSyncTitle")}</h3>
          <p className="footnote">{t("cxSyncHint")}</p>
          <Field label={t("cxSyncDirection")}>
            <select
              value={direction}
              onChange={(e) =>
                setDirection(e.target.value as "download" | "upload")
              }
            >
              <option value="download">{t("cxDownload")}</option>
              <option value="upload">{t("cxUpload")}</option>
            </select>
          </Field>
          <button
            disabled={disabled}
            onClick={() =>
              void run(async () => {
                if (await confirm(t("cxSyncConsent")))
                  await act("connectionSyncSave", {
                    id: config.id,
                    resource,
                    range,
                    direction,
                    confirm: true,
                  });
              })
            }
          >
            {t("cxSyncSave")}
          </button>
          <Table
            headers={[
              t("name"),
              t("tfFile"),
              t("cxSyncDirection"),
              t("status"),
              t("actions"),
            ]}
            rows={profiles
              .filter((p) => p.connection === config.id)
              .map((p) => [
                p.name,
                p.fileName,
                p.direction === "download" ? t("cxDownload") : t("cxUpload"),
                p.lastRun ? (p.lastRun.ok ? "OK" : localizedMessage(p.lastRun.message)) : "—",
                <button
                  key="run"
                  disabled={disabled}
                  onClick={() =>
                    void run(async () => {
                      if (await confirm(t("cxSyncConsent")))
                        return act<SyncRunResult>("connectionSyncRun", {
                          profile: p.id,
                          confirm: true,
                        });
                    })
                  }
                >
                  {t("cxSyncNow")}
                </button>,
              ])}
          />
        </>
      )}
    </section>
  );
}
