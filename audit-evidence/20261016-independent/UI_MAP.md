# Static UI control map

This inventories JSX sites; one site may generate many runtime controls. Presence is not proof of successful execution. Submit buttons and summary elements may use native behavior.

| Source | Control | Label / attributes | Handler | Direct IPC literals |
|---|---|---|---|---|
| src/renderer/Analytics.tsx:34 | button |  {t(label)}  | onClick: {() => setTab(k)} |  |
| src/renderer/Analytics.tsx:114 | select |  {(["revenue", "profit", "qty"] as const).map((m) => ( <option key={m} value={m}> {t(`anMetric_${m}` as Key)} </option> ))}  | onChange: {(e) => setMetric(e.target.value as typeof metric)} |  |
| src/renderer/Analytics.tsx:126 | select |  <option value="month">{t("anBucket_month")}</option>  <option value="week">{t("anBucket_week")}</option>  | onChange: {(e) => setBucket(e.target.value as typeof bucket)} |  |
| src/renderer/Analytics.tsx:135 | input | type="number" min={1} max={99} value={aShare} | onChange: {(e) => setA(e.target.value)} |  |
| src/renderer/Analytics.tsx:144 | input | type="number" min={2} max={100} value={bShare} | onChange: {(e) => setB(e.target.value)} |  |
| src/renderer/Analytics.tsx:153 | input | type="number" min={1} max={500} value={xCv} | onChange: {(e) => setX(e.target.value)} |  |
| src/renderer/Analytics.tsx:162 | input | type="number" min={1} max={1000} value={yCv} | onChange: {(e) => setY(e.target.value)} |  |
| src/renderer/Analytics.tsx:320 | input | type="number" min={1} max={3650} value={days} | onChange: {(e) => setDays(e.target.value)} |  |
| src/renderer/Analytics.tsx:372 | input | type="number" min={0} max={100} value={threshold} | onChange: {(e) => setThreshold(e.target.value)} |  |
| src/renderer/Analytics.tsx:381 | select |  <option value="sales">{t("anBasis_sales")}</option>  <option value="catalog">{t("anBasis_catalog")}</option>  | onChange: {(e) => setBasis(e.target.value as typeof basis)} |  |
| src/renderer/App.tsx:377 | button |  {t("newProduct")}  | onClick: {() => editProduct()} |  |
| src/renderer/App.tsx:380 | button |  {t("export")}  | onClick: {() => exportReport("catalog")} | export |
| src/renderer/App.tsx:383 | select |  <option value="">{t("allCategories")}</option>  {data.categories.map((c) => ( <option key={c}>{c}</option> ))}  | onChange: {(e) => { setCategory(e.target.value); setPage(0); }} |  |
| src/renderer/App.tsx:396 | select |  {(["name", "price", "sku"] as const).map((k) => ( <option key={k} value={k}> {t(k)} </option> ))}  | onChange: {(e) => setSort(e.target.value)} |  |
| src/renderer/App.tsx:407 | button |  {t("bulkPrice")} ( {selected.length} ) | onClick: {() => setModal( <PriceForm ids={selected} close={() => { setSelected([]); close(); }} />, ) } | bulkPrice |
| src/renderer/App.tsx:437 | input | type="checkbox" aria-label={p.sku} checked={selected.includes(p.id)} | onChange: {(e) => setSelected((s) => e.target.checked ? [...s, p.id] : s.filter((id) => id !== p.id), ) } |  |
| src/renderer/App.tsx:458 | button | {t("edit")} | onClick: {() => editProduct(p)} |  |
| src/renderer/App.tsx:459 | button |  {t("archive")}  | onClick: {() => safe(async () => { if (await confirm(t("confirmArchive"))) await act("productSave", { ...p, active: false }); }) } | productSave |
| src/renderer/App.tsx:478 | button |  {t("previous")}  | onClick: {() => setPage((p) => p - 1)} |  |
| src/renderer/App.tsx:481 | button |  {t("next")}  | onClick: {() => setPage((p) => p + 1)} |  |
| src/renderer/App.tsx:498 | button |  {t(kind === "store" ? "newStore" : "newSupplier")}  | onClick: {() => editEntity(kind)} |  |
| src/renderer/App.tsx:516 | button |  {t("edit")}  <ChevronRight size={14} />  | onClick: {() => editEntity(kind, e)} |  |
| src/renderer/App.tsx:536 | button |  {t("stockOperation")}  | onClick: {() => setModal( <DocumentForm sale={false} store={store} close={close} />, ) } |  |
| src/renderer/App.tsx:546 | button | {t("export")} | onClick: {() => exportReport("stock")} | export |
| src/renderer/App.tsx:576 | button |  {t("stReserve")}  | onClick: {() => setModal(<ReserveForm balance={b} close={close} />) } |  |
| src/renderer/App.tsx:606 | button |  {t("receive")}  | onClick: {() => safe(async () => { if (await confirm(t("receive"))) await act("receiveTransfer", { id: d.id }); }) } | receiveTransfer |
| src/renderer/App.tsx:633 | button |  {t("newSale")}  | onClick: {() => setModal(<DocumentForm sale store={store} close={close} />) } |  |
| src/renderer/App.tsx:641 | button | {t("export")} | onClick: {() => exportReport("sales")} | export |
| src/renderer/App.tsx:663 | button |  {t("returnItems")}  | onClick: {() => safe(async () => { const lines = await act<Line[]>("lines", { id: d.id }); setModal( <ReturnForm doc={d} lines={lines} close={close} />, ); }) } | lines |
| src/renderer/App.tsx:720 | button |  <FileSpreadsheet size={24} />  <strong>{t(k)}</strong>  <span> {t("export")} <ArrowUpRight size={15} /> </span>  | onClick: {() => exportReport(k)} | export |
| src/renderer/App.tsx:731 | button | PDF | onClick: {() => printReport(k)} | docPdf |
| src/renderer/App.tsx:754 | summary | {t("description")} |  |  |
| src/renderer/App.tsx:772 | select |  <option value="ru">Русский</option>  <option value="uk">Українська</option>  <option value="en">English</option>  | onChange: {(e) => safe(() => changeSettings({ language: e.target.value })) } |  |
| src/renderer/App.tsx:784 | select |  <option value="light">{t("light")}</option>  <option value="dark">{t("dark")}</option>  | onChange: {(e) => safe(() => changeSettings({ theme: e.target.value })) } |  |
| src/renderer/App.tsx:795 | select |  {["UAH", "RUB", "EUR", "USD"].map((c) => ( <option key={c}>{c}</option> ))}  | onChange: {(e) => safe(() => changeSettings({ currency: e.target.value })) } |  |
| src/renderer/App.tsx:807 | select |  <option value="off">{t("off")}</option>  <option value="daily">{t("daily")}</option>  | onChange: {(e) => safe(() => changeSettings({ autoBackup: e.target.value })) } |  |
| src/renderer/App.tsx:818 | select |  <option value=";">{t("semicolon")}</option>  <option value=",">{t("comma")}</option>  <option value={"\t"}>{t("tabChar")}</option>  <option value="\|">{t("pipe")}</option>  | onChange: {(e) => safe(() => changeSettings({ csvDelimiter: e.target.value })) } |  |
| src/renderer/App.tsx:831 | select |  <option value="utf-8-bom">{t("utf8bom")}</option>  <option value="utf-8">{t("utf8")}</option>  <option value="windows-1251">{t("cp1251")}</option>  | onChange: {(e) => safe(() => changeSettings({ csvEncoding: e.target.value })) } |  |
| src/renderer/App.tsx:854 | button |  {t("backup")}  | onClick: {() => safe(() => act("backup"))} | backup |
| src/renderer/App.tsx:861 | button |  {t("restore")}  | onClick: {() => safe(() => act("restore"))} | restore |
| src/renderer/App.tsx:867 | button |  {t("backups")}  | onClick: {() => safe(async () => { const copies = await act<string[]>("backups"); setModal( <Modal title={t("backups")} close={close}> <ul> {copies.map((c) => ( <li key={c}>{c}</li> ))} </ul> </Modal>, ); }) } | backups |
| src/renderer/App.tsx:890 | button |  {t(data.demo ? "exitDemo" : "startDemo")}  | onClick: {() => safe(async () => { setStore(""); setSearch(""); setPage(0); setCategory(""); setSelected([]); await act("demo", { enabled: !data.demo }); }) } | demo |
| src/renderer/App.tsx:906 | button |  {t("resetDemo")}  | onClick: {() => safe(async () => { if (await confirm(t("resetDemoConfirm"))) { setStore(""); setSearch(""); setPage(0); setCategory(""); setSelected([]); await act("demoReset"); } }) } | demoReset |
| src/renderer/App.tsx:973 | button |  <Icon size={19} />  <span>{t(key)}</span>  {key === "automation" && attention > 0 && ( <span className="nav-badge" aria-hidden="true"> {attention} </span> )}  {section === key && <span className="nav-dot" />}  | onClick: {() => openSection(key)} |  |
| src/renderer/App.tsx:1003 | select |  <option value="">{t("network")}</option>  {data.stores.map((s) => ( <option key={s.id} value={s.id}> {s.name} {s.kind === "warehouse" ? ` · ${t("stKindWarehouse")}` : ""} </option> ))}  | onChange: {(e) => setStore(e.target.value)} |  |
| src/renderer/App.tsx:1016 | button |  {theme === "light" ? <Moon size={19} /> : <Sun size={19} />}  | onClick: {() => safe(() => act("preferences", { theme: theme === "light" ? "dark" : "light", }), ) } | preferences |
| src/renderer/App.tsx:1035 | button |  <Lock size={19} />  | onClick: {lock} |  |
| src/renderer/App.tsx:1045 | button |  <Bell size={19} />  {(data.metrics.low > 0 \|\| attention > 0) && <i />}  | onClick: {() => setNotification((v) => !v)} | notifications |
| src/renderer/App.tsx:1065 | input | aria-label={t("search")} placeholder={t("search")} value={search} | onChange: {(e) => { setSearch(e.target.value); setPage(0); }} |  |
| src/renderer/App.tsx:1083 | button |  {t("automation")} : {t("wfTabApprovals")} {" "}  {automation?.pending ?? 0} · {t("wfTabNotices")} {" "}  {automation?.unread ?? 0}  | onClick: {() => openSection("automation")} |  |
| src/renderer/App.tsx:1098 | button | {t("allTime")} | onClick: {() => preset("all")} |  |
| src/renderer/App.tsx:1099 | button | {t("today")} | onClick: {() => preset("today")} |  |
| src/renderer/App.tsx:1100 | button |  {t("yesterday")}  | onClick: {() => preset("yesterday")} |  |
| src/renderer/App.tsx:1103 | button | {t("days7")} | onClick: {() => preset(7)} |  |
| src/renderer/App.tsx:1104 | button | {t("days30")} | onClick: {() => preset(30)} |  |
| src/renderer/App.tsx:1105 | button | {t("month")} | onClick: {() => preset("month")} |  |
| src/renderer/App.tsx:1108 | input | type="date" value={from} | onChange: {(e) => setFrom(e.target.value)} |  |
| src/renderer/App.tsx:1116 | input | type="date" value={to} | onChange: {(e) => setTo(e.target.value)} |  |
| src/renderer/App.tsx:1129 | button | × | onClick: {() => setError("")} |  |
| src/renderer/App.tsx:1143 | button |  {t("cancel")}  | onClick: {() => safe(() => window.storeflow.call("cancel"))} | cancel |
| src/renderer/App.tsx:1165 | button |  {t("cancel")}  | onClick: {() => { confirmation.resolve(false); setConfirmation(null); }} | cancel |
| src/renderer/App.tsx:1173 | button |  {t("confirm")}  | onClick: {() => { confirmation.resolve(true); setConfirmation(null); }} |  |
| src/renderer/App.tsx:1223 | input | value={price} | onChange: {(e) => setPrice(e.target.value)} |  |
| src/renderer/App.tsx:1227 | button |  {t("save")}  | onClick: {() => { void (async () => { await act("bulkPrice", { ids, price: scaled(price, 2) }); close(); })().catch((e) => setError(String(e))); }} | bulkPrice |
| src/renderer/Assistant.tsx:115 | textarea | aria-label={t("asQuery")} rows={2} maxLength={500} value={query} placeholder={t("asQueryHint")} | onChange: {(e) => setQuery(e.target.value)}; onKeyDown: {(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(query); } }} |  |
| src/renderer/Assistant.tsx:131 | button |  {t("asMake")}  | onClick: {() => ask(query)} |  |
| src/renderer/Assistant.tsx:140 | input | type="checkbox" checked={useModel} | onChange: {(e) => setUseModel(e.target.checked)} |  |
| src/renderer/Assistant.tsx:153 | button |  {t(k)}  | onClick: {() => ask(t(k))} |  |
| src/renderer/Assistant.tsx:163 | button |  {h}  | onClick: {() => ask(h)} |  |
| src/renderer/Assistant.tsx:253 | button |  {s.kind === "navigate" ? t("asOpen") : s.kind === "write" ? t("asRun") : t("asSave")}  | onClick: {() => void run(s)} |  |
| src/renderer/Auth.tsx:79 | form |  <h1>{brandName}</h1>  <h2> {t(mode === "login" ? "auSignInTitle" : "auRecoverTitle")} </h2>  {mode === "login" && ( <> <Field label={t("auName")}> <input autoFocus autoComplete="username" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /> </Field> <Field label={t("auPin")}> <input type="password" inputMode="numeric" autoComplete="current-password" value={pin} maxLength={40} onChange={(e) => setPin(e.target.value)} /> </Field> </> )}  {mode === "recover" && ( <> <p className="footnote">{t("auRecoverIntro")}</p> <Field label={t("auRecoverCode")}> <input autoFocus autoCompl | onSubmit: {(e) => { e.preventDefault(); if (mode !== "recovered") void submit(); }} | login |
| src/renderer/Auth.tsx:94 | input | autoFocus autoComplete="username" value={name} maxLength={40} | onChange: {(e) => setName(e.target.value)} |  |
| src/renderer/Auth.tsx:103 | input | type="password" inputMode="numeric" autoComplete="current-password" value={pin} maxLength={40} | onChange: {(e) => setPin(e.target.value)} |  |
| src/renderer/Auth.tsx:118 | input | autoFocus autoComplete="off" spellCheck={false} value={code} maxLength={40} | onChange: {(e) => setCode(e.target.value)} |  |
| src/renderer/Auth.tsx:128 | input | type="password" inputMode="numeric" autoComplete="new-password" value={pin} maxLength={12} | onChange: {(e) => setPin(e.target.value)} |  |
| src/renderer/Auth.tsx:156 | button |  {t("auRecoveryDone")}  | onClick: {() => issued && onSignedIn(issued.user)} |  |
| src/renderer/Auth.tsx:164 | button |  {t(mode === "login" ? "auSignIn" : "auRecoverGo")}  |  | login |
| src/renderer/Auth.tsx:178 | button |  {t(mode === "login" ? "auForgot" : "auBack")}  | onClick: {() => { setMode(mode === "login" ? "recover" : "login"); setError(""); setPin(""); }} | login |
| src/renderer/Auth.tsx:304 | select |  {roles.map((r) => ( <option key={r} value={r}> {t(`auRole_${r}` as Key)} </option> ))}  | onChange: {(e) => run(act("userSetRole", { id: u.id, role: e.target.value })) } | userSetRole |
| src/renderer/Auth.tsx:324 | button |  {t("auSetPin")}  | onClick: {() => { setPinFor(u); setModalPin(""); setModalAgain(""); setError(""); }} |  |
| src/renderer/Auth.tsx:336 | button |  {t(u.active ? "auDeactivate" : "auActivate")}  | onClick: {() => run(act("userSetActive", { id: u.id, active: !u.active })) } | userSetActive |
| src/renderer/Auth.tsx:345 | button |  {t("auRemove")}  | onClick: {() => void confirm(t("auRemoveConfirm")).then((yes) => { if (yes) run(act("userRemove", { id: u.id })); }) } | userRemove |
| src/renderer/Auth.tsx:364 | input | value={name} maxLength={40} autoComplete="off" | onChange: {(e) => setName(e.target.value)} |  |
| src/renderer/Auth.tsx:373 | select |  {roles.map((r) => ( <option key={r} value={r}> {t(`auRole_${r}` as Key)} </option> ))}  | onChange: {(e) => setRole(e.target.value as Role)} |  |
| src/renderer/Auth.tsx:383 | input | type="password" inputMode="numeric" autoComplete="new-password" value={pin} maxLength={12} | onChange: {(e) => setPin(e.target.value)} |  |
| src/renderer/Auth.tsx:393 | input | type="password" inputMode="numeric" autoComplete="new-password" value={again} maxLength={12} | onChange: {(e) => setAgain(e.target.value)} |  |
| src/renderer/Auth.tsx:405 | button |  {t(session.protected ? "auAddUser" : "auEnable")}  | onClick: {create} |  |
| src/renderer/Auth.tsx:413 | button |  {t("auProtectionOff")}  | onClick: {() => { setOff(true); setModalPin(""); setError(""); }} |  |
| src/renderer/Auth.tsx:438 | input | type="password" inputMode="numeric" autoComplete="new-password" autoFocus value={modalPin} maxLength={12} | onChange: {(e) => setModalPin(e.target.value)} |  |
| src/renderer/Auth.tsx:449 | input | type="password" inputMode="numeric" autoComplete="new-password" value={modalAgain} maxLength={12} | onChange: {(e) => setModalAgain(e.target.value)} |  |
| src/renderer/Auth.tsx:465 | button | {t("auCancel")} | onClick: {() => setPinFor(null)} |  |
| src/renderer/Auth.tsx:466 | button |  {t("auSave")}  | onClick: {() => { const bad = problem(modalPin, modalAgain); if (bad) return setError(bad); run(act("userSetPin", { id: pinFor.id, pin: modalPin }), () => setPinFor(null), ); }} | userSetPin |
| src/renderer/Auth.tsx:487 | input | type="password" inputMode="numeric" autoComplete="current-password" autoFocus value={modalPin} maxLength={40} | onChange: {(e) => setModalPin(e.target.value)} |  |
| src/renderer/Auth.tsx:503 | button | {t("auCancel")} | onClick: {() => setOff(false)} |  |
| src/renderer/Auth.tsx:504 | button |  {t("auProtectionOff")}  | onClick: {() => void act("protectionOff", { pin: modalPin }) .then(() => { setOff(false); setUsers([]); sessionChanged({ protected: false, user: null }); }) .catch((e) => setError(cleanError(e))) } | protectionOff |
| src/renderer/Auth.tsx:530 | button |  {t("auRecoveryDone")}  | onClick: {() => setRecovery(null)} |  |
| src/renderer/Automation.tsx:93 | button |  {t("wfRetry")}  | onClick: {automationChanged} |  |
| src/renderer/Automation.tsx:100 | button |  {t(label)}  {count(k) > 0 && <span className="tab-count">{count(k)}</span>}  | onClick: {() => setTab(k)} |  |
| src/renderer/Automation.tsx:255 | button |  {t("wfCreate")}  | onClick: {() => setEditor({ def: { name: "", enabled: false, trigger: { kind: "manual" }, steps: [], }, }) } |  |
| src/renderer/Automation.tsx:272 | select |  <option value="">—</option>  {templates.map((x) => ( <option key={x.id} value={x.id}> {t(`wfTemplate_${x.id}` as Key)} </option> ))}  | onChange: {(e) => { const found = templates.find((x) => x.id === e.target.value); if (found) setEditor({ def: found.make() }); }} |  |
| src/renderer/Automation.tsx:288 | button |  {t("wfImport")}  | onClick: {() => void act<WorkflowRow \| null>("workflowImport", {}) .then((row) => { if (!row) return; setInfo(t("wfImported")); done(); }) .catch(fail) } | workflowImport |
| src/renderer/Automation.tsx:316 | input | key="e" type="checkbox" checked={w.enabled} disabled={busy} aria-label={`${t("wfEnabled")}: ${w.name}`} | onChange: {(e) => void act("workflowToggle", { id: w.id, enabled: e.target.checked, }) .then(done) .catch(fail) } | workflowToggle |
| src/renderer/Automation.tsx:342 | button |  {t("wfRun")}  | onClick: {() => void act("workflowRun", { id: w.id }) .then(() => { done(); showRuns(); }) .catch(fail) } | workflowRun |
| src/renderer/Automation.tsx:356 | button |  {t("wfEdit")}  | onClick: {() => setEditor({ id: w.id, def: w.def })} |  |
| src/renderer/Automation.tsx:362 | button |  {t("wfExport")}  | onClick: {() => void act("workflowExport", { id: w.id }) .then(done) .catch(fail) } | workflowExport |
| src/renderer/Automation.tsx:373 | button |  {t("wfDelete")}  | onClick: {() => void confirm(t("wfDeleteConfirm")).then((yes) => { if (yes) void act("workflowDelete", { id: w.id }) .then(done) .catch(fail); }) } | workflowDelete |
| src/renderer/Automation.tsx:439 | select |  <option value="">{t("wfFilterAll")}</option>  <option value="active">{t("wfFilterActive")}</option>  <option value="failed">{t("wfFilterFailed")}</option>  | onChange: {(e) => setFilter(e.target.value as typeof filter)} |  |
| src/renderer/Automation.tsx:471 | button |  {t("wfDetails")}  | onClick: {() => void window.storeflow .call<RunDetail>("workflowRunDetail", { id: r.id }) .then(setDetail) .catch(fail) } | workflowRunDetail |
| src/renderer/Automation.tsx:483 | button |  {t("wfCancelRun")}  | onClick: {() => void act("workflowCancel", { id: r.id }) .then(automationChanged) .catch(fail) } | workflowCancel |
| src/renderer/Automation.tsx:587 | button |  {t("wfApprove")}  | onClick: {() => void confirm(t("wfApproveConfirm")).then((yes) => { if (yes) void act("workflowApprove", { id: r.id, confirm: true }) .then(automationChanged) .catch(fail); }) } | workflowApprove |
| src/renderer/Automation.tsx:602 | button |  {t("wfReject")}  | onClick: {() => void act("workflowReject", { id: r.id }) .then(automationChanged) .catch(fail) } | workflowReject |
| src/renderer/Automation.tsx:632 | button |  {t("wfMarkAllRead")}  | onClick: {() => void act("notificationsRead", {}) .then(automationChanged) .catch((e) => setError(message(e))) } | notificationsRead |
| src/renderer/Background.tsx:34 | input | type="checkbox" checked={status.enabled} disabled={busy \|\| !status.available} | onChange: {(e) => void act<Status>("backgroundSet", { enabled: e.target.checked }) .then(setStatus) .catch((e) => setError(String(e))) } | backgroundSet |
| src/renderer/Background.tsx:48 | button |  {t("bgQuit")}  | onClick: {() => void confirm(t("bgQuitConfirm")) .then((ok) => (ok ? act("backgroundQuit") : undefined)) .catch((e) => setError(String(e))) } | backgroundQuit |
| src/renderer/CompanyForm.tsx:68 | input | value={form[key]} maxLength={400} | onChange: {(e) => setForm({ ...form, [key]: e.target.value })} |  |
| src/renderer/CompanyForm.tsx:77 | textarea | rows={2} maxLength={500} value={form.footer} | onChange: {(e) => setForm({ ...form, footer: e.target.value })} |  |
| src/renderer/CompanyForm.tsx:91 | button |  {t("docLogoPick")}  | onClick: {() => run("companyLogo", {})} | companyLogo |
| src/renderer/CompanyForm.tsx:95 | button |  {t("docLogoClear")}  | onClick: {() => run("companyLogoClear", {})} | companyLogoClear |
| src/renderer/CompanyForm.tsx:101 | button |  {t("docCompanySave")}  | onClick: {() => run("companySave", form)} | companySave |
| src/renderer/Connections.tsx:105 | select |  <option value="">{t("cxNew")}</option>  {items.map((v) => ( <option key={v.id} value={v.id}> {v.name} · {v.connected ? t("cxConnected") : t("cxDisconnected")} </option> ))}  | onChange: {(e) => { const item = items.find((v) => v.id === e.target.value); setConfig(item ?? empty); setSecret(""); setRows([]); setMessage(""); setError(""); }} |  |
| src/renderer/Connections.tsx:125 | form |  <div className="form-grid"> <Field label={t("cxName")}> <input required maxLength={150} value={config.name} onChange={(e) => setConfig({ ...config, name: e.target.value })} /> </Field> <Field label={t("cxKind")}> <select value={config.provider} onChange={(e) => setConfig({ ...config, provider: e.target.value as ConnectionInfo["provider"], }) } > <option value="googleSheets">Google Sheets</option> <option value="oneDrive">OneDrive / Microsoft Graph</option> <option value="rest">REST / CRM / POS</option> </select> </Field> {config.provider === "rest" ? ( <Field label={t("cxBase")}> <input requi | onSubmit: {(e) => { e.preventDefault(); void run(async () => { const saved = await act<ConnectionInfo>("connectionSave", config); setConfig(saved); }); }} | connectionSave |
| src/renderer/Connections.tsx:136 | input | required maxLength={150} value={config.name} | onChange: {(e) => setConfig({ ...config, name: e.target.value })} |  |
| src/renderer/Connections.tsx:144 | select |  <option value="googleSheets">Google Sheets</option>  <option value="oneDrive">OneDrive / Microsoft Graph</option>  <option value="rest">REST / CRM / POS</option>  | onChange: {(e) => setConfig({ ...config, provider: e.target.value as ConnectionInfo["provider"], }) } |  |
| src/renderer/Connections.tsx:160 | input | required value={config.baseUrl} | onChange: {(e) => setConfig({ ...config, baseUrl: e.target.value }) } |  |
| src/renderer/Connections.tsx:170 | input | required value={config.clientId} | onChange: {(e) => setConfig({ ...config, clientId: e.target.value }) } |  |
| src/renderer/Connections.tsx:181 | select |  {adapters.map((id) => ( <option key={id} value={id}> {id === "rest" ? "REST" : id} </option> ))}  | onChange: {(e) => setConfig({ ...config, adapter: e.target.value === "rest" ? undefined : e.target.value, }) } |  |
| src/renderer/Connections.tsx:201 | input | value={config.tenant} | onChange: {(e) => setConfig({ ...config, tenant: e.target.value }) } |  |
| src/renderer/Connections.tsx:210 | button |  {t("save")}  |  |  |
| src/renderer/Connections.tsx:221 | input | type="password" autoComplete="new-password" value={secret} | onChange: {(e) => setSecret(e.target.value)} |  |
| src/renderer/Connections.tsx:229 | button |  {t("cxSecretSave")}  | onClick: {() => void run(async () => { await act("connectionSecret", { id: config.id, value: secret, }); setSecret(""); }) } | connectionSecret |
| src/renderer/Connections.tsx:244 | button |  {t("cxSignIn")}  | onClick: {() => void run(() => act("connectionAuthorize", { id: config.id })) } | connectionAuthorize |
| src/renderer/Connections.tsx:253 | button |  {t("cxDisconnect")}  | onClick: {() => void run(() => act("connectionDisconnect", { id: config.id })) } | connectionDisconnect |
| src/renderer/Connections.tsx:263 | input | value={resource} | onChange: {(e) => setResource(e.target.value)} |  |
| src/renderer/Connections.tsx:270 | input | value={range} | onChange: {(e) => setRange(e.target.value)} |  |
| src/renderer/Connections.tsx:274 | button |  {t("cxInspect")}  | onClick: {() => void run(async () => { setRows( await act<RemoteInfo[]>("connectionInspect", { id: config.id, resource, range, }), ); }) } | connectionInspect |
| src/renderer/Connections.tsx:290 | button |  {t("cxDownload")}  | onClick: {() => void run(() => act("connectionDownload", { id: config.id, resource, range }), ) } | connectionDownload |
| src/renderer/Connections.tsx:300 | button |  {t("cxUpload")}  | onClick: {() => void run(async () => { if (await confirm(t("cxUploadConfirm"))) await act("connectionUpload", { id: config.id, resource, range, confirm: true, }); }) } | connectionUpload |
| src/renderer/Connections.tsx:324 | select |  <option value="download">{t("cxDownload")}</option>  <option value="upload">{t("cxUpload")}</option>  | onChange: {(e) => setDirection(e.target.value as "download" \| "upload") } |  |
| src/renderer/Connections.tsx:334 | button |  {t("cxSyncSave")}  | onClick: {() => void run(async () => { if (await confirm(t("cxSyncConsent"))) await act("connectionSyncSave", { id: config.id, resource, range, direction, confirm: true, }); }) } | connectionSyncSave |
| src/renderer/Connections.tsx:366 | button |  {t("cxSyncNow")}  | onClick: {() => void run(async () => { if (await confirm(t("cxSyncConsent"))) await act("connectionSyncRun", { profile: p.id, confirm: true, }); }) } | connectionSyncRun |
| src/renderer/DataTools.tsx:60 | button |  {t(k === "clean" ? "dtCleaning" : "dtChecks")}  | onClick: {() => setTab(k)} |  |
| src/renderer/DataTools.tsx:81 | summary | {t("dtFunctions")} |  |  |
| src/renderer/DataTools.tsx:86 | button |  {t("dtUndo")}  | onClick: {() => guard(() => history("excelUndo"))} | excelUndo |
| src/renderer/DataTools.tsx:92 | button |  {t("dtRedo")}  | onClick: {() => guard(() => history("excelRedo"))} | excelRedo |
| src/renderer/DataTools.tsx:98 | button |  {t("dtPreview")}  | onClick: {() => guard(() => run(false))} |  |
| src/renderer/DataTools.tsx:104 | button |  {t("dtApply")}  | onClick: {() => guard(() => run(true))} |  |
| src/renderer/DataTools.tsx:157 | summary | {t("dtExamples")} |  |  |
| src/renderer/DataTools.tsx:229 | input | type="checkbox" checked={list.includes(h)} | onChange: {(e) => toggle(list, set, h, e.target.checked)} |  |
| src/renderer/DataTools.tsx:246 | select |  <option value="">—</option>  {headers.map((h) => ( <option key={h}>{h}</option> ))}  | onChange: {(e) => setIdColumn(e.target.value)} |  |
| src/renderer/DataTools.tsx:256 | select |  {( ["barcode", "ean13", "ean8", "upca", "gtin14", "sku"] as const ).map((k) => ( <option key={k} value={k}> {k.toUpperCase()} </option> ))}  | onChange: {(e) => setIdKind(e.target.value as typeof idKind)} |  |
| src/renderer/DataTools.tsx:271 | input | type="checkbox" checked={anomalies} | onChange: {(e) => setAnomalies(e.target.checked)} |  |
| src/renderer/DataTools.tsx:280 | button |  {t("dtRunChecks")}  | onClick: {() => { onError(""); void act<CheckResult[]>("excelCheck", { token: preview.token, sheet, checks, }) .then(setResults) .catch((e) => onError(e instanceof Error ? e.message : String(e)), ); }} | excelCheck |
| src/renderer/DocJournal.tsx:58 | select |  <option value="">{t("docAllKinds")}</option>  {numberedKinds.map((k) => ( <option key={k} value={k}> {t(numberedLabel(k))} </option> ))}  | onChange: {(e) => setKind(e.target.value as NumberedKind \| "")} |  |
| src/renderer/DocJournal.tsx:94 | button |  {t("docOpen")}  | onClick: {() => show(r)} |  |
| src/renderer/DocJournal.tsx:97 | button | PDF | onClick: {() => file("docPdf", r)} | docPdf |
| src/renderer/DocJournal.tsx:104 | button | XLSX | onClick: {() => file("docXlsx", r)} | docXlsx |
| src/renderer/DocJournal.tsx:112 | button |  {t("docCancel")}  | onClick: {() => void confirm(t("docCancelConfirm")).then((yes) => { if (yes) void act("docCancel", { id: r.id }) .then(() => setTick((n) => n + 1)) .catch(fail); }) } | docCancel |
| src/renderer/Documents.tsx:97 | button |  {t(label)}  | onClick: {() => setTab(k)} |  |
| src/renderer/Documents.tsx:350 | select |  {kinds.map((k) => ( <option key={k} value={k}> {t(`docK_${k}` as Key)} </option> ))}  | onChange: {(e) => setKind(e.target.value as Kind)} |  |
| src/renderer/Documents.tsx:362 | select |  <option value="ru">Русский</option>  <option value="uk">Українська</option>  <option value="en">English</option>  | onChange: {(e) => setLang(e.target.value as DocLang)} |  |
| src/renderer/Documents.tsx:376 | select |  <option value="">{t("docAllKinds")}</option>  {postedKinds.map((k) => ( <option key={k} value={k}> {t(k as Key)} </option> ))}  | onChange: {(e) => { setPostedKind(e.target.value); setPostedId(""); }} |  |
| src/renderer/Documents.tsx:400 | input | type="radio" name="posted" checked={postedId === r.id} aria-label={`${t(r.kind as Key)} ${date} ${r.storeName}`} | onChange: {() => setPostedId(r.id)} |  |
| src/renderer/Documents.tsx:444 | select |  <option value="">—</option>  {orders.map((o) => ( <option key={o.id} value={o.id}> {o.number} · {o.supplierName} · {money(o.total)} </option> ))}  | onChange: {(e) => setOrderId(e.target.value)} |  |
| src/renderer/Documents.tsx:461 | input | value={customer} maxLength={300} | onChange: {(e) => setCustomer(e.target.value)} |  |
| src/renderer/Documents.tsx:468 | textarea | rows={3} maxLength={1000} value={details} | onChange: {(e) => setDetails(e.target.value)} |  |
| src/renderer/Documents.tsx:477 | input | type="date" value={validUntil} | onChange: {(e) => setValidUntil(e.target.value)} |  |
| src/renderer/Documents.tsx:497 | input | key="q" className="num" aria-label={`${t("docQty")}: ${l.sku}`} value={l.qty} | onChange: {(e) => patchLine(setLines, l.key, { qty: e.target.value }) } |  |
| src/renderer/Documents.tsx:506 | input | key="p" className="num" aria-label={`${t("docPrice")}: ${l.sku}`} value={l.price} | onChange: {(e) => patchLine(setLines, l.key, { price: e.target.value }) } |  |
| src/renderer/Documents.tsx:515 | button | × | onClick: {() => setLines((list) => list.filter((x) => x.key !== l.key)) } |  |
| src/renderer/Documents.tsx:528 | textarea | rows={2} maxLength={2000} value={note} | onChange: {(e) => setNote(e.target.value)} |  |
| src/renderer/Documents.tsx:541 | select |  <option value="retail">{t("docRetail")}</option>  <option value="wholesale">{t("docWholesale")}</option>  | onChange: {(e) => setPriceKind(e.target.value as typeof priceKind) } |  |
| src/renderer/Documents.tsx:552 | select |  <option value="">{t("docAllCategories")}</option>  {categories.map((c) => ( <option key={c}>{c}</option> ))}  | onChange: {(e) => setCategory(e.target.value)} |  |
| src/renderer/Documents.tsx:563 | input | type="checkbox" checked={inStock} | onChange: {(e) => setInStock(e.target.checked)} |  |
| src/renderer/Documents.tsx:572 | select |  <option value="">{t("docAllStores")}</option>  {data.stores.map((s) => ( <option key={s.id} value={s.id}> {s.name} </option> ))}  | onChange: {(e) => setStore(e.target.value)} |  |
| src/renderer/Documents.tsx:586 | input | type="checkbox" checked={barcode} | onChange: {(e) => setBarcode(e.target.checked)} |  |
| src/renderer/Documents.tsx:610 | input | key="q" className="num" aria-label={`${t("docCopies")}: ${l.sku}`} value={l.qty} | onChange: {(e) => patchLine(setTags, l.key, { qty: e.target.value }) } |  |
| src/renderer/Documents.tsx:619 | button | × | onClick: {() => setTags((list) => list.filter((x) => x.key !== l.key)) } |  |
| src/renderer/Documents.tsx:633 | select |  {labelLayoutIds.map((id) => ( <option key={id} value={id}> {t(layoutKey(id))} </option> ))}  | onChange: {(e) => setLayout(e.target.value as Layout)} |  |
| src/renderer/Documents.tsx:645 | select |  {(["auto", "code128", "qr", "none"] as const).map((c) => ( <option key={c} value={c}> {t(`docCode_${c}` as Key)} </option> ))}  | onChange: {(e) => setCode(e.target.value as typeof code)} |  |
| src/renderer/Documents.tsx:658 | input | type="checkbox" checked={showSku} | onChange: {(e) => setShowSku(e.target.checked)} |  |
| src/renderer/Documents.tsx:672 | select |  {reportIds.map((r) => ( <option key={r} value={r}> {t(r as Key)} </option> ))}  | onChange: {(e) => setReport(e.target.value as typeof report)} |  |
| src/renderer/Documents.tsx:685 | select |  <option value="">{t("docAllStores")}</option>  {data.stores.map((s) => ( <option key={s.id} value={s.id}> {s.name} </option> ))}  | onChange: {(e) => setStore(e.target.value)} |  |
| src/renderer/Documents.tsx:695 | input | type="date" value={from} | onChange: {(e) => setFrom(e.target.value)} |  |
| src/renderer/Documents.tsx:702 | input | type="date" value={to} | onChange: {(e) => setTo(e.target.value)} |  |
| src/renderer/Documents.tsx:718 | button |  {t("docIssue")}  | onClick: {issue} |  |
| src/renderer/Documents.tsx:726 | button |  {t("docPdf")}  | onClick: {() => save("docPdf")} | docPdf |
| src/renderer/Documents.tsx:729 | button |  {t("docXlsx")}  | onClick: {() => save("docXlsx")} | docXlsx |
| src/renderer/Excel.tsx:108 | button |  {t("openExcel")}  | onClick: {() => { void open().catch(() => {}); }} |  |
| src/renderer/Excel.tsx:117 | button | {t("newWorkbook")} | onClick: {() => setScratch(true)} |  |
| src/renderer/Excel.tsx:142 | button |  {t("editWorkbook")}  | onClick: {() => setEditor(true)} |  |
| src/renderer/Excel.tsx:145 | button | {t("dataTools")} | onClick: {() => setTools(true)} |  |
| src/renderer/Excel.tsx:164 | summary |  {t("previewWarnings")} ( {preview.warnings.length} ) |  |  |
| src/renderer/Excel.tsx:177 | select |  <option value="auto">{t("autoDetect")}</option>  {[ "utf-8", "windows-1251", "utf-16le", "utf-16be", "ibm866", "koi8-u", ].map((e) => ( <option key={e} value={e}> {e} </option> ))}  | onChange: {(e) => setEncoding(e.target.value)} |  |
| src/renderer/Excel.tsx:198 | select |  <option value="auto">{t("autoDetect")}</option>  <option value=";">{t("semicolon")}</option>  <option value=",">{t("comma")}</option>  <option value={"\t"}>{t("tabChar")}</option>  <option value="\|">{t("pipe")}</option>  | onChange: {(e) => setDelimiter(e.target.value)} |  |
| src/renderer/Excel.tsx:210 | button |  {t("reread")}  | onClick: {() => { void reread().catch(() => {}); }} |  |
| src/renderer/Excel.tsx:222 | select |  {preview.sheets.map((s) => ( <option key={s.name}>{s.name}</option> ))}  | onChange: {(e) => chooseSheet(preview, e.target.value)} |  |
| src/renderer/Excel.tsx:232 | select |  <option value="catalog">{t("catalog")}</option>  <option value="stock">{t("stockImport")}</option>  <option value="sales">{t("salesImport")}</option>  | onChange: {(e) => { setMode(e.target.value); setValidation(null); }} |  |
| src/renderer/Excel.tsx:245 | select |  <option value="create">{t("createOnly")}</option>  <option value="update">{t("updateConfirmed")}</option>  | onChange: {(e) => { setPolicy(e.target.value); setValidation(null); }} |  |
| src/renderer/Excel.tsx:257 | select |  <option value="">—</option>  {data.templates.map((s) => ( <option key={s.name}>{s.name}</option> ))}  | onChange: {(e) => { const temp = data.templates.find( (s) => s.name === e.target.value, ); if (temp) { setMapping(JSON.parse(temp.mapping)); setValidation(null); } }} |  |
| src/renderer/Excel.tsx:283 | select |  <option value="">—</option>  {sheet.headers.map((h) => ( <option key={h}>{h}</option> ))}  | onChange: {(e) => { setMapping({ ...mapping, [k]: e.target.value }); setValidation(null); }} |  |
| src/renderer/Excel.tsx:299 | input | aria-label={t("template")} placeholder={t("template")} value={template} | onChange: {(e) => setTemplate(e.target.value)} |  |
| src/renderer/Excel.tsx:305 | button |  {t("saveTemplate")}  | onClick: {() => { void act("templateSave", { name: template, mapping }).catch( () => {}, ); }} | templateSave |
| src/renderer/Excel.tsx:315 | button |  {t("validate")}  | onClick: {() => { void act<Validation>("excelValidate", input) .then(setValidation) .catch(() => {}); }} | excelValidate |
| src/renderer/Excel.tsx:350 | button |  {t("export")}  | onClick: {() => { void act("excelSave", { headers: ["#", t("errors")], rows: validation.errors.map((r) => [ String(r.row), r.message, ]), }).catch(() => {}); }} | excelSave, export |
| src/renderer/Excel.tsx:364 | button |  {t("commit")}  | onClick: {() => { void (async () => { if (!(await confirm(t("commit")))) return; const result = await act<string>("excelCommit", { ...input, id: crypto.randomUUID(), }); setMessage(result); setValidation(null); })().catch(() => {}); }} | excelCommit |
| src/renderer/Excel.tsx:432 | textarea | value={headers} | onChange: {(e) => setHeaders(e.target.value)} |  |
| src/renderer/Excel.tsx:438 | textarea | rows={10} value={rows} | onChange: {(e) => setRows(e.target.value)} |  |
| src/renderer/Excel.tsx:445 | button |  {t("save")}  | onClick: {() => { void act("excelSave", { headers: headers.split("\t"), rows: rows .split("\n") .filter(Boolean) .map((r) => r.split("\t")), }) .then(() => setScratch(false)) .catch(() => {}); }} | excelSave |
| src/renderer/Forms.tsx:58 | form |  {error && ( <p className="error-text" role="alert"> {error} </p> )}  <Field label={t("active")}> <input type="checkbox" name="active" defaultChecked={product?.active ?? true} /> </Field>  <div className="form-grid"> {(["sku", "name", "barcode", "category", "brand"] as const).map( (k) => ( <Field key={k} label={t(k)}> <input name={k} defaultValue={product?.[k] ?? ""} required={k === "sku" \|\| k === "name"} maxLength={300} /> </Field> ), )} <Field label={t("unit")}> <select name="unit" defaultValue={product?.unit ?? "pcs"}> {(["pcs", "kg", "l"] as const).map((k) => ( <option key={k} value={k}> { | onSubmit: {(e) => { void save(e).catch((e) => setError(e instanceof Error ? e.message : String(e)), ); }} | cancel |
| src/renderer/Forms.tsx:71 | input | type="checkbox" name="active" defaultChecked={product?.active ?? true} |  |  |
| src/renderer/Forms.tsx:81 | input | name={k} defaultValue={product?.[k] ?? ""} required={k === "sku" \|\| k === "name"} maxLength={300} |  |  |
| src/renderer/Forms.tsx:91 | select |  {(["pcs", "kg", "l"] as const).map((k) => ( <option key={k} value={k}> {t(k)} </option> ))}  |  |  |
| src/renderer/Forms.tsx:101 | input | name={k} inputMode="decimal" defaultValue={String( (product?.[k] ?? 0) / (k === "minimum" ? 1000 : 100), )} required |  |  |
| src/renderer/Forms.tsx:112 | select |  <option value="">—</option>  {data.suppliers .filter((s) => s.active \|\| s.id === product?.supplier) .map((s) => ( <option key={s.id} value={s.id}> {s.name} </option> ))}  |  |  |
| src/renderer/Forms.tsx:124 | textarea | name="description" defaultValue={product?.description ?? ""} |  |  |
| src/renderer/Forms.tsx:131 | summary | {t("stMoreFields")} |  |  |
| src/renderer/Forms.tsx:134 | input | name="wholesale" inputMode="decimal" defaultValue={String((product?.wholesale ?? 0) / 100)} |  |  |
| src/renderer/Forms.tsx:141 | input | name="manufacturer" maxLength={150} defaultValue={product?.manufacturer ?? ""} |  |  |
| src/renderer/Forms.tsx:158 | input | name={k} inputMode="decimal" defaultValue={String((product?.[k] ?? 0) / 1000)} |  |  |
| src/renderer/Forms.tsx:166 | input | name="shelfDays" type="number" min={0} max={36500} defaultValue={product?.shelfDays ?? 0} |  |  |
| src/renderer/Forms.tsx:175 | input | name="location" maxLength={150} defaultValue={product?.location ?? ""} |  |  |
| src/renderer/Forms.tsx:182 | input | name="image" maxLength={500} defaultValue={product?.image ?? ""} |  |  |
| src/renderer/Forms.tsx:191 | button |  {t("cancel")}  | onClick: {close} | cancel |
| src/renderer/Forms.tsx:194 | button |  {t("save")}  |  |  |
| src/renderer/Forms.tsx:254 | form |  {error && ( <p className="error-text" role="alert"> {error} </p> )}  <Field label={t("name")}> <input name="name" defaultValue={entity?.name ?? ""} required /> </Field>  <Field label={t("active")}> <input name="active" type="checkbox" defaultChecked={entity ? Boolean(entity.active) : true} /> </Field>  {kind === "store" && ( <Field label={t("stKindLabel")}> <select name="kind" defaultValue={store?.kind ?? "store"}> <option value="store">{t("stKindStore")}</option> <option value="warehouse">{t("stKindWarehouse")}</option> </select> </Field> )}  <Field label={t("address")}> <input name="address | onSubmit: {(e) => { void save(e).catch((e) => setError(e instanceof Error ? e.message : String(e)), ); }} | cancel |
| src/renderer/Forms.tsx:267 | input | name="name" defaultValue={entity?.name ?? ""} required |  |  |
| src/renderer/Forms.tsx:270 | input | name="active" type="checkbox" defaultChecked={entity ? Boolean(entity.active) : true} |  |  |
| src/renderer/Forms.tsx:278 | select |  <option value="store">{t("stKindStore")}</option>  <option value="warehouse">{t("stKindWarehouse")}</option>  |  |  |
| src/renderer/Forms.tsx:285 | input | name="address" defaultValue={store?.address ?? supplier?.address ?? ""} |  |  |
| src/renderer/Forms.tsx:291 | input | name="contact" defaultValue={entity?.contact ?? ""} |  |  |
| src/renderer/Forms.tsx:296 | input | name="phone" maxLength={60} defaultValue={supplier?.phone ?? ""} |  |  |
| src/renderer/Forms.tsx:303 | input | name="email" type="email" maxLength={200} defaultValue={supplier?.email ?? ""} |  |  |
| src/renderer/Forms.tsx:311 | select |  <option value="">{t("stNone")}</option>  {(["UAH", "RUB", "EUR", "USD"] as const).map((c) => ( <option key={c}>{c}</option> ))}  |  |  |
| src/renderer/Forms.tsx:319 | input | name="paymentTerms" maxLength={300} defaultValue={supplier?.paymentTerms ?? ""} |  |  |
| src/renderer/Forms.tsx:326 | input | name="leadDays" type="number" min={0} max={3650} defaultValue={supplier?.leadDays ?? 0} |  |  |
| src/renderer/Forms.tsx:335 | input | name="minOrder" inputMode="decimal" defaultValue={String((supplier?.minOrder ?? 0) / 100)} |  |  |
| src/renderer/Forms.tsx:342 | textarea | name="note" maxLength={1000} defaultValue={supplier?.note ?? ""} |  |  |
| src/renderer/Forms.tsx:351 | button |  {t("cancel")}  | onClick: {close} | cancel |
| src/renderer/Forms.tsx:354 | button |  {t("save")}  |  |  |
| src/renderer/Forms.tsx:482 | form |  {error && ( <p className="error-text" role="alert"> {error} </p> )}  <div className="form-grid"> <Field label={t("store")}> <select name="store" defaultValue={store} required> <option value="">{t("selectStore")}</option> {data.stores .filter((s) => s.active) .map((s) => ( <option key={s.id} value={s.id}> {s.name} </option> ))} </select> </Field> {!sale && ( <Field label={t("operation")}> <select value={kind} onChange={(e) => setKind(e.target.value)}> {( [ "receipt", "writeoff", "supplierReturn", "adjustment", "transfer", ] as const ).map((k) => ( <option key={k} value={k}> {t(k)} </option> )) | onSubmit: {(e) => { void save(e).catch((e) => setError(e instanceof Error ? e.message : String(e)), ); }} | cancel, post |
| src/renderer/Forms.tsx:496 | select |  <option value="">{t("selectStore")}</option>  {data.stores .filter((s) => s.active) .map((s) => ( <option key={s.id} value={s.id}> {s.name} </option> ))}  |  |  |
| src/renderer/Forms.tsx:509 | select |  {( [ "receipt", "writeoff", "supplierReturn", "adjustment", "transfer", ] as const ).map((k) => ( <option key={k} value={k}> {t(k)} </option> ))}  | onChange: {(e) => setKind(e.target.value)} |  |
| src/renderer/Forms.tsx:528 | select |  <option value="">—</option>  {data.stores .filter((s) => s.active) .map((s) => ( <option key={s.id} value={s.id}> {s.name} </option> ))}  |  |  |
| src/renderer/Forms.tsx:541 | input | name="note" required={kind === "adjustment"} |  |  |
| src/renderer/Forms.tsx:545 | input | value={query} | onChange: {(e) => setQuery(e.target.value)} |  |
| src/renderer/Forms.tsx:548 | select |  <option value="fefo">{t("lotFEFO")}</option>  <option value="fifo">{t("lotFIFO")}</option>  | onChange: {(e) => setLotPolicy(e.target.value as "fifo" \| "fefo")} |  |
| src/renderer/Forms.tsx:561 | select |  <option value="">—</option>  {options .filter((p) => p.active) .map((p) => ( <option key={p.id} value={p.id}> {p.sku} · {p.name} </option> ))}  | onChange: {(e) => { const p = options.find((p) => p.id === e.target.value); update(i, { product: e.target.value, price: p ? String((sale ? p.price : p.cost) / 100) : "", }); }} |  |
| src/renderer/Forms.tsx:583 | input | required value={line.qty} | onChange: {(e) => update(i, { qty: e.target.value })} |  |
| src/renderer/Forms.tsx:591 | input | value={line.price} | onChange: {(e) => update(i, { price: e.target.value })} |  |
| src/renderer/Forms.tsx:599 | input | value={line.discount} | onChange: {(e) => update(i, { discount: e.target.value })} |  |
| src/renderer/Forms.tsx:605 | button |  {t("remove")}  | onClick: {() => setLines((prev) => prev.filter((_, j) => j !== i)) } |  |
| src/renderer/Forms.tsx:615 | summary | {t("lotTitle")} |  |  |
| src/renderer/Forms.tsx:617 | input | value={line.batch ?? ""} | onChange: {(e) => update(i, { batch: e.target.value })} |  |
| src/renderer/Forms.tsx:623 | input | value={line.serials ?? ""} | onChange: {(e) => update(i, { serials: e.target.value })} |  |
| src/renderer/Forms.tsx:630 | input | type="date" value={line.expiry ?? ""} | onChange: {(e) => update(i, { expiry: e.target.value })} |  |
| src/renderer/Forms.tsx:641 | button |  {t("addLine")}  | onClick: {() => setLines((prev) => [ ...prev, { key: crypto.randomUUID(), product: "", qty: "1", price: "", discount: "0", }, ]) } |  |
| src/renderer/Forms.tsx:661 | input | value={discount} | onChange: {(e) => setDiscount(e.target.value)} |  |
| src/renderer/Forms.tsx:672 | button |  {t("cancel")}  | onClick: {close} | cancel |
| src/renderer/Forms.tsx:675 | button |  {t("post")}  |  | post |
| src/renderer/Forms.tsx:710 | form |  {error && ( <p className="error-text" role="alert"> {error} </p> )}  {lines.map((l) => ( <Field key={l.id} label={`${l.name} · ${quantity(l.qty - l.returned)} ${t(l.unit as Key)}`} > <input name={l.id} defaultValue="0" disabled={l.returned === l.qty} /> </Field> ))}  <div className="modal-actions"> <button type="button" onClick={close}> {t("cancel")} </button> <button className="primary" disabled={busy}> {t("post")} </button> </div>  | onSubmit: {(e) => { void save(e).catch((e) => setError(e instanceof Error ? e.message : String(e)), ); }} | cancel, post |
| src/renderer/Forms.tsx:727 | input | name={l.id} defaultValue="0" disabled={l.returned === l.qty} |  |  |
| src/renderer/Forms.tsx:735 | button |  {t("cancel")}  | onClick: {close} | cancel |
| src/renderer/Forms.tsx:738 | button |  {t("post")}  |  | post |
| src/renderer/Integrations.tsx:125 | input | type="checkbox" checked={enabled} | onChange: {(e) => setEnabled(e.target.checked)} |  |
| src/renderer/Integrations.tsx:136 | input | value={(config as TelegramConfig).chatId} maxLength={40} | onChange: {(e) => patch({ chatId: e.target.value })} |  |
| src/renderer/Integrations.tsx:146 | input | value={(config as LlmConfig).baseUrl} maxLength={300} placeholder="https://api.openai.com/v1" | onChange: {(e) => patch({ baseUrl: e.target.value })} |  |
| src/renderer/Integrations.tsx:155 | input | value={(config as LlmConfig).model} maxLength={100} placeholder="gpt-4o-mini" | onChange: {(e) => patch({ model: e.target.value })} |  |
| src/renderer/Integrations.tsx:167 | input | value={(config as WebhookConfig).url} maxLength={500} | onChange: {(e) => patch({ url: e.target.value })} |  |
| src/renderer/Integrations.tsx:175 | input | value={(config as WebhookConfig).headerName} maxLength={64} | onChange: {(e) => patch({ headerName: e.target.value })} |  |
| src/renderer/Integrations.tsx:196 | input | type="checkbox" checked={config.mirror} | onChange: {(e) => patch({ mirror: e.target.checked })} |  |
| src/renderer/Integrations.tsx:205 | select |  {levels.map((l) => ( <option key={l} value={l}> {t(`wfLevel_${l}` as Key)} </option> ))}  | onChange: {(e) => patch({ minLevel: e.target.value as NotifyLevel }) } |  |
| src/renderer/Integrations.tsx:230 | input | type="password" autoComplete="off" spellCheck={false} value={secret} maxLength={500} | onChange: {(e) => setSecret(e.target.value)} |  |
| src/renderer/Integrations.tsx:239 | button |  {t("igTokenSave")}  | onClick: {() => void act("integrationSecretSet", { id: info.id, value: secret }) .then(() => { setSecret(""); done(t("igTokenSaved")); }) .catch(fail) } | integrationSecretSet |
| src/renderer/Integrations.tsx:253 | button |  {t("igTokenClear")}  | onClick: {() => void act("integrationSecretClear", { id: info.id }) .then(() => done(t("igTokenMissing"))) .catch(fail) } | integrationSecretClear |
| src/renderer/Integrations.tsx:270 | button |  {t("igSave")}  | onClick: {save} |  |
| src/renderer/Integrations.tsx:278 | button |  {t("igTest")}  | onClick: {() => void act<SendResult>("integrationTest", { id: info.id }) .then((r) => { setStatus({ ok: r.ok, text: r.message }); reload(); }) .catch(fail) } | integrationTest |
| src/renderer/Lots.tsx:38 | input | type="search" value={search} maxLength={100} | onChange: {(e) => { setSearch(e.target.value); setLimit(PAGE); }} |  |
| src/renderer/Lots.tsx:49 | input | type="checkbox" checked={expiring} | onChange: {(e) => setExpiring(e.target.checked)} |  |
| src/renderer/Lots.tsx:84 | button |  {t("lotHistory")}  | onClick: {() => setSelected(r.id)} |  |
| src/renderer/Lots.tsx:90 | button |  {t("lotMore")}  | onClick: {() => setLimit((v) => Math.min(MAX, v + PAGE))} |  |
| src/renderer/Lots.tsx:119 | button |  {t("lotMore")}  | onClick: {() => setHistoryLimit((v) => Math.min(HISTORY_MAX, v + HISTORY_PAGE)) } |  |
| src/renderer/OpBuilder.tsx:325 | select |  {cleanOpNames.map((n) => ( <option key={n} value={n}> {t(`op_${n}` as Key)} </option> ))}  | onChange: {(e) => setNext(e.target.value as CleanOpName)} |  |
| src/renderer/OpBuilder.tsx:336 | button |  {t("dtAddStep")}  | onClick: {() => onChange([...ops, make(next)])} |  |
| src/renderer/OpBuilder.tsx:355 | button | ↑ | onClick: {() => move(i, -1)} |  |
| src/renderer/OpBuilder.tsx:363 | button | ↓ | onClick: {() => move(i, 1)} |  |
| src/renderer/OpBuilder.tsx:371 | button |  {t("dtRemoveStep")}  | onClick: {() => onChange(ops.filter((_, j) => j !== i))} |  |
| src/renderer/OpBuilder.tsx:397 | input | type="checkbox" checked={selected.includes(h)} | onChange: {(e) => { const list = e.target.checked ? [...selected, h] : selected.filter((x) => x !== h); set(i, { [f.name]: f.all && !list.length ? undefined : list, }); }} |  |
| src/renderer/OpBuilder.tsx:420 | select |  {headers.map((h) => ( <option key={h}>{h}</option> ))}  | onChange: {(e) => set(i, { [f.name]: e.target.value }) } |  |
| src/renderer/OpBuilder.tsx:437 | select |  {f.options.map(([v, k]) => ( <option key={v} value={v}> {t(k)} </option> ))}  | onChange: {(e) => set(i, { [f.name]: e.target.value }) } |  |
| src/renderer/OpBuilder.tsx:455 | input | type="checkbox" checked={!!value} | onChange: {(e) => set(i, { [f.name]: e.target.checked }) } |  |
| src/renderer/OpBuilder.tsx:469 | input | aria-label={t(f.label)} type="number" value={value === undefined ? "" : String(value)} | onChange: {(e) => set(i, { [f.name]: e.target.value === "" ? undefined : Number(e.target.value), }) } |  |
| src/renderer/OpBuilder.tsx:489 | input | aria-label={t(f.label)} value={Array.isArray(value) ? value.join(", ") : ""} | onChange: {(e) => { const parts = e.target.value .split(",") .map((s) => s.trim()); set(i, { [f.name]: f.kind === "numlist" ? parts.filter(Boolean).map(Number) : parts.filter(Boolean), }); }} |  |
| src/renderer/OpBuilder.tsx:521 | input | aria-label={t(f.label)} placeholder={ f.kind === "text" ? f.placeholder : undefined } value={(value as string \| undefined) ?? ""} | onChange: {(e) => set(i, { [f.name]: e.target.value }) } |  |
| src/renderer/PricelistImport.tsx:200 | select |  <option value="">—</option>  {r.product && !r.candidates.some((c) => c.id === r.product!.id) && ( <option value={r.product.id}>{productCell(r)}</option> )}  {r.candidates.map((c) => ( <option key={c.id} value={c.id}> {c.sku} · {c.name} ({Math.round(c.score * 100)}%) </option> ))}  | onChange: {(e) => decide([{ row: r.row, product: e.target.value \|\| null }]) } |  |
| src/renderer/PricelistImport.tsx:217 | button |  {t("plPickFind")}  | onClick: {() => setPicking(r.row)} |  |
| src/renderer/PricelistImport.tsx:223 | input | key="t" type="checkbox" aria-label={`${t(on === "apply" ? "plApplyRow" : "plCreateRow")} ${r.row}`} disabled={!enabled} checked={r.decision === on} | onChange: {(e) => decide([{ row: r.row, decision: e.target.checked ? on : "skip" }]) } |  |
| src/renderer/PricelistImport.tsx:393 | select |  {suppliers.map((s) => ( <option key={s.id} value={s.id}> {s.name} </option> ))}  | onChange: {(e) => { setSupplier(e.target.value); setSummary(null); setPage(null); if (preview) void guess(headers, e.target.value); }} |  |
| src/renderer/PricelistImport.tsx:409 | button |  {t("plChooseFile")}  | onClick: {() => void chooseFile().catch(fail)} |  |
| src/renderer/PricelistImport.tsx:424 | select |  {preview.sheets.map((s) => ( <option key={s.name}>{s.name}</option> ))}  | onChange: {(e) => { setSheet(e.target.value); void guess( preview.sheets.find((s) => s.name === e.target.value) ?.headers ?? [], ); }} |  |
| src/renderer/PricelistImport.tsx:442 | select |  <option value="">—</option>  {headers.map((h) => ( <option key={h}>{h}</option> ))}  | onChange: {(e) => setMap((m) => ({ ...m, [key]: e.target.value })) } |  |
| src/renderer/PricelistImport.tsx:456 | select |  <option value="">{t("plCurrencyAuto")}</option>  {priceCurrencies.map((c) => ( <option key={c}>{c}</option> ))}  | onChange: {(e) => setCurrency(e.target.value)} |  |
| src/renderer/PricelistImport.tsx:467 | input | type="date" value={rateDate} | onChange: {(e) => setRateDate(e.target.value)} |  |
| src/renderer/PricelistImport.tsx:474 | input | inputMode="decimal" value={rate} | onChange: {(e) => setRate(e.target.value)} |  |
| src/renderer/PricelistImport.tsx:481 | input | type="number" min={1} max={1000} value={suspicious} | onChange: {(e) => setSuspicious(e.target.value)} |  |
| src/renderer/PricelistImport.tsx:490 | select |  <option value="none">{t("plCostNone")}</option>  <option value="primary">{t("plCostPrimary")}</option>  <option value="all">{t("plCostAll")}</option>  | onChange: {(e) => setCostMode(e.target.value)} |  |
| src/renderer/PricelistImport.tsx:501 | input | value={newCategory} | onChange: {(e) => setNewCategory(e.target.value)} |  |
| src/renderer/PricelistImport.tsx:510 | input | type="checkbox" checked={recalc} | onChange: {(e) => setRecalc(e.target.checked)} |  |
| src/renderer/PricelistImport.tsx:518 | input | type="checkbox" checked={createNew} | onChange: {(e) => setCreateNew(e.target.checked)} |  |
| src/renderer/PricelistImport.tsx:525 | button |  {t("plAnalyze")}  | onClick: {() => void analyze().catch(fail)} |  |
| src/renderer/PricelistImport.tsx:556 | button |  {t(`plTab_${k}` as Key)} ( {tabCount(k)} ) | onClick: {() => { setTab(k); setLimit(100); }} |  |
| src/renderer/PricelistImport.tsx:571 | input | aria-label={t("search")} placeholder={t("search")} value={search} | onChange: {(e) => setSearch(e.target.value)} |  |
| src/renderer/PricelistImport.tsx:577 | button |  {t("plExport")}  | onClick: {() => void act("pricelistExport", { id: summary.id, tab }).catch(fail) } | pricelistExport |
| src/renderer/PricelistImport.tsx:601 | button |  {t("stMore")}  | onClick: {() => setLimit((n) => Math.min(n + 100, 500))} |  |
| src/renderer/PricelistImport.tsx:607 | button |  {t("plApply")} ( {totals.selected} ) | onClick: {() => void apply().catch(fail)} |  |
| src/renderer/PricelistImport.tsx:656 | input | value={query} autoFocus | onChange: {(e) => setQuery(e.target.value)} |  |
| src/renderer/PricelistImport.tsx:663 | select |  <option value="">—</option>  {found.map((p) => ( <option key={p.id} value={p.id}> {p.sku} · {p.name} </option> ))}  | onChange: {(e) => setChoice(e.target.value)} |  |
| src/renderer/PricelistImport.tsx:673 | button | {t("cancel")} | onClick: {close} | cancel |
| src/renderer/PricelistImport.tsx:674 | button |  {t("plPick")}  | onClick: {() => onPick(choice)} |  |
| src/renderer/Pricelists.tsx:43 | button |  {t(label)}  | onClick: {() => setTab(k)} |  |
| src/renderer/Pricelists.tsx:114 | select |  {priceCurrencies .filter((c) => c !== base) .map((c) => ( <option key={c}>{c}</option> ))}  | onChange: {(e) => setCurrency(e.target.value as PriceCurrency)} |  |
| src/renderer/Pricelists.tsx:126 | input | type="date" value={day} | onChange: {(e) => setDay(e.target.value)} |  |
| src/renderer/Pricelists.tsx:133 | input | inputMode="decimal" value={value} | onChange: {(e) => setValue(e.target.value)} |  |
| src/renderer/Pricelists.tsx:140 | input | value={note} maxLength={200} | onChange: {(e) => setNote(e.target.value)} |  |
| src/renderer/Pricelists.tsx:148 | button |  {t("plRateAdd")}  | onClick: {() => { setError(""); void act<ExchangeRateRow[]>("rateSave", { currency, day, rate: scaled(value, 6), note, }) .then((r) => { setRows(r); setValue(""); setNote(""); }) .catch(fail); }} | rateSave |
| src/renderer/Pricelists.tsx:186 | button |  {t("ruleRemove")}  | onClick: {() => void act<ExchangeRateRow[]>("rateDelete", { currency: r.currency, day: r.day, }) .then(setRows) .catch(fail) } | rateDelete |
| src/renderer/Pricelists.tsx:255 | select |  <option value="">—</option>  {data.suppliers.map((s) => ( <option key={s.id} value={s.id}> {s.name} </option> ))}  | onChange: {(e) => setTarget(e.target.value)} |  |
| src/renderer/Pricelists.tsx:264 | select |  <option value="">—</option>  {data.categories.map((c) => ( <option key={c}>{c}</option> ))}  | onChange: {(e) => setTarget(e.target.value)} |  |
| src/renderer/Pricelists.tsx:272 | input | placeholder={t("stFindProduct")} value={query} | onChange: {(e) => setQuery(e.target.value)} |  |
| src/renderer/Pricelists.tsx:277 | select |  <option value="">—</option>  {found.map((p) => ( <option key={p.id} value={p.id}> {p.sku} · {p.name} </option> ))}  | onChange: {(e) => setTarget(e.target.value)} |  |
| src/renderer/Pricelists.tsx:299 | select |  {markupScopes.map((s) => ( <option key={s} value={s}> {t(`plScope_${s}` as Key)} </option> ))}  | onChange: {(e) => { setScope(e.target.value as MarkupScope); setTarget(""); }} |  |
| src/renderer/Pricelists.tsx:315 | input | inputMode="decimal" value={percent} | onChange: {(e) => setPercent(e.target.value)} |  |
| src/renderer/Pricelists.tsx:322 | select |  {roundings.map((r) => ( <option key={r} value={r}> {t(roundingKey(r))} </option> ))}  | onChange: {(e) => setRounding(e.target.value as Rounding)} |  |
| src/renderer/Pricelists.tsx:334 | input | value={note} maxLength={200} | onChange: {(e) => setNote(e.target.value)} |  |
| src/renderer/Pricelists.tsx:343 | button |  {t("plMarkupAdd")}  | onClick: {() => { setError(""); void act<MarkupRuleRow[]>("markupSave", { scope, target, percent: basisPoints(percent), rounding, note, }) .then(setRows) .catch(fail); }} | markupSave |
| src/renderer/Pricelists.tsx:380 | button |  {t("ruleRemove")}  | onClick: {() => void act<MarkupRuleRow[]>("markupDelete", { id: r.id }) .then(setRows) .catch(fail) } | markupDelete |
| src/renderer/Pricelists.tsx:442 | button |  {t("plRollback")}  | onClick: {() => void (async () => { setError(""); if (!(await confirm(t("plRollbackConfirm")))) return; const result = await act<PricelistRollbackResult>( "pricelistRollback", { id: r.id, confirm: true }, ); setMessage( t("plRollbackDone") .replace("{a}", String(result.restored)) .replace("{b}", String(result.conflicts)) .replace("{c}", String(result.archived)), ); load(); })().catch((e) => setError(e instanceof Error ? e.message : String(e)), ) } | pricelistRollback |
| src/renderer/ProductPicker.tsx:38 | input | aria-label={label} placeholder={label} value={query} | onChange: {(e) => setQuery(e.target.value)} |  |
| src/renderer/ProductPicker.tsx:48 | button |  <code>{p.sku}</code>  <span>{p.name}</span> {" "}  <small>{money(p.price)}</small>  | onClick: {() => { onPick(p); setQuery(""); setFound([]); }} |  |
| src/renderer/PurchaseOrders.tsx:54 | button |  {t("poNew")}  | onClick: {() => setView({ kind: "editor" })} |  |
| src/renderer/PurchaseOrders.tsx:57 | select |  <option value="all">{t("poStatusAll")}</option>  <option value="open">{t("poStatusOpen")}</option>  {purchaseStatuses.map((s) => ( <option key={s} value={s}> {t(`poStatus_${s}` as Key)} </option> ))}  | onChange: {(e) => setStatus(e.target.value)} |  |
| src/renderer/PurchaseOrders.tsx:70 | select |  <option value="">{t("poAllSuppliers")}</option>  {data.suppliers.map((s) => ( <option key={s.id} value={s.id}> {s.name} </option> ))}  | onChange: {(e) => setSupplier(e.target.value)} |  |
| src/renderer/PurchaseOrders.tsx:114 | button |  {t("poOpen")}  | onClick: {() => setView({ kind: "detail", id: o.id })} |  |
| src/renderer/PurchaseOrders.tsx:229 | select |  {suppliers.map((s) => ( <option key={s.id} value={s.id}> {s.name} </option> ))}  | onChange: {(e) => setSupplier(e.target.value)} |  |
| src/renderer/PurchaseOrders.tsx:241 | select |  {stores.map((s) => ( <option key={s.id} value={s.id}> {s.name} </option> ))}  | onChange: {(e) => setStore(e.target.value)} |  |
| src/renderer/PurchaseOrders.tsx:250 | input | type="date" value={expected} | onChange: {(e) => setExpected(e.target.value)} |  |
| src/renderer/PurchaseOrders.tsx:257 | input | maxLength={2000} value={note} | onChange: {(e) => setNote(e.target.value)} |  |
| src/renderer/PurchaseOrders.tsx:265 | input | aria-label={t("stFindProduct")} placeholder={t("stFindProduct")} value={query} | onChange: {(e) => setQuery(e.target.value)} |  |
| src/renderer/PurchaseOrders.tsx:271 | select |  <option value="">—</option>  {found.map((p) => ( <option key={p.id} value={p.id}> {p.sku} · {p.name} </option> ))}  | onChange: {(e) => setPick(e.target.value)} |  |
| src/renderer/PurchaseOrders.tsx:283 | button |  {t("poAddLine")}  | onClick: {() => { const p = found.find((x) => x.id === pick); if (!p) return; setLines((l) => [ ...l, { product: p.id, sku: p.sku, name: p.name, unit: p.unit, qty: "1", price: "", }, ]); setPick(""); }} |  |
| src/renderer/PurchaseOrders.tsx:318 | input | key="q" className="narrow" inputMode="decimal" aria-label={`${t("quantity")} ${l.sku}`} value={l.qty} | onChange: {(e) => set(i, { qty: e.target.value })} |  |
| src/renderer/PurchaseOrders.tsx:326 | input | key="p" className="narrow" inputMode="decimal" aria-label={`${t("poPriceUnit")} ${l.sku}`} placeholder={t("poPriceAuto")} value={l.price} | onChange: {(e) => set(i, { price: e.target.value })} |  |
| src/renderer/PurchaseOrders.tsx:335 | button |  {t("ruleRemove")}  | onClick: {() => setLines((x) => x.filter((_, j) => j !== i))} |  |
| src/renderer/PurchaseOrders.tsx:346 | button |  {t("cancel")}  | onClick: {close} | cancel |
| src/renderer/PurchaseOrders.tsx:349 | button |  {t("poSaveDraft")}  | onClick: {() => void save().catch((e) => setError(e instanceof Error ? e.message : String(e)), ) } |  |
| src/renderer/PurchaseOrders.tsx:482 | button |  {t("poEdit")}  | onClick: {() => onEdit(d)} |  |
| src/renderer/PurchaseOrders.tsx:485 | button |  {t("poDelete")}  | onClick: {() => step("purchaseDelete", "poDeleteConfirm")} | purchaseDelete |
| src/renderer/PurchaseOrders.tsx:491 | button |  {t("poApprove")}  | onClick: {() => step("purchaseApprove")} | purchaseApprove |
| src/renderer/PurchaseOrders.tsx:502 | button |  {t("poReopen")}  | onClick: {() => step("purchaseReopen")} | purchaseReopen |
| src/renderer/PurchaseOrders.tsx:505 | button |  {t("poSend")}  | onClick: {() => step("purchaseSend", "poSendConfirm", { confirm: true }) } | purchaseSend |
| src/renderer/PurchaseOrders.tsx:517 | button |  {t("poReceive")}  | onClick: {() => setSub("receive")} |  |
| src/renderer/PurchaseOrders.tsx:526 | button |  {t("poClose")}  | onClick: {() => step("purchaseClose", "poCloseConfirm")} | purchaseClose |
| src/renderer/PurchaseOrders.tsx:534 | button |  {t("poCancel")}  | onClick: {() => step("purchaseCancel", "poCancelConfirm")} | purchaseCancel |
| src/renderer/PurchaseOrders.tsx:541 | button |  {t("poExport")}  | onClick: {() => void act("purchaseExport", { id }).catch((e) => fail(e)) } | purchaseExport |
| src/renderer/PurchaseOrders.tsx:549 | button |  {t("docPdf")}  | onClick: {() => void act("docPdf", { source: { kind: "purchaseOrder", id }, lang: data.settings.language === "uk" \|\| data.settings.language === "en" ? data.settings.language : "ru", }).catch((e) => fail(e)) } | docPdf |
| src/renderer/PurchaseOrders.tsx:564 | button |  {t("poReconcile")}  | onClick: {() => setSub("reconcile")} |  |
| src/renderer/PurchaseOrders.tsx:635 | input | maxLength={100} value={invoice} | onChange: {(e) => setInvoice(e.target.value)} |  |
| src/renderer/PurchaseOrders.tsx:653 | input | key="q" className="narrow" inputMode="decimal" aria-label={`${t("poReceiveNow")} ${l.sku}`} value={qtys[l.product] ?? ""} | onChange: {(e) => setQtys((m) => ({ ...m, [l.product]: e.target.value })) } |  |
| src/renderer/PurchaseOrders.tsx:663 | input | key="p" className="narrow" inputMode="decimal" aria-label={`${t("poReceivePrice")} ${l.sku}`} value={prices[l.product] ?? ""} | onChange: {(e) => setPrices((m) => ({ ...m, [l.product]: e.target.value })) } |  |
| src/renderer/PurchaseOrders.tsx:676 | button |  {t("cancel")}  | onClick: {close} | cancel |
| src/renderer/PurchaseOrders.tsx:679 | button |  {t("poReceiveBtn")}  | onClick: {() => void submit().catch((e) => setError(e instanceof Error ? e.message : String(e)), ) } |  |
| src/renderer/PurchaseOrders.tsx:741 | select |  {optional && <option value="">—</option>}  {!optional && <option value="" disabled />}  {headers.map((h) => ( <option key={h}>{h}</option> ))}  | onChange: {(e) => setMap((m) => ({ ...m, [key]: e.target.value }))} |  |
| src/renderer/PurchaseOrders.tsx:762 | button |  {t("poRecChoose")}  | onClick: {() => void choose().catch(fail)} |  |
| src/renderer/PurchaseOrders.tsx:772 | select |  {preview.sheets.map((s) => ( <option key={s.name}>{s.name}</option> ))}  | onChange: {(e) => { setSheet(e.target.value); guess( preview.sheets.find((s) => s.name === e.target.value) ?.headers ?? [], ); setResult(null); }} |  |
| src/renderer/PurchaseOrders.tsx:794 | button |  {t("poRecRun")}  | onClick: {() => void run(false).catch(fail)} |  |
| src/renderer/PurchaseOrders.tsx:802 | button |  {t("poRecSave")}  | onClick: {() => void run(true).catch(fail)} |  |
| src/renderer/Purchasing.tsx:31 | button |  {t(label)}  | onClick: {() => setTab(k)} |  |
| src/renderer/Purchasing.tsx:123 | input | key="i" type="checkbox" aria-label={`${t("poInclude")} ${l.sku}`} checked={!skip.has(l.product)} | onChange: {(e) => setSkip((s) => { const next = new Set(s); if (e.target.checked) next.delete(l.product); else next.add(l.product); return next; }) } |  |
| src/renderer/Purchasing.tsx:156 | input | key="q" className="narrow" inputMode="decimal" aria-label={`${t("poColOrder")} ${l.sku}`} value={edits[l.product] ?? String(l.qty / 1000)} | onChange: {(e) => setEdits((m) => ({ ...m, [l.product]: e.target.value })) } |  |
| src/renderer/Purchasing.tsx:200 | select |  {stores.map((s) => ( <option key={s.id} value={s.id}> {s.name} </option> ))}  | onChange: {(e) => setStore(e.target.value)} |  |
| src/renderer/Purchasing.tsx:209 | select |  {windows.map((w) => ( <option key={w} value={w}> {w} </option> ))}  | onChange: {(e) => setWindowDays( Number(e.target.value) as (typeof windows)[number], ) } |  |
| src/renderer/Purchasing.tsx:225 | input | type="number" min={0} max={365} value={coverDays} | onChange: {(e) => setCoverDays(e.target.value)} |  |
| src/renderer/Purchasing.tsx:234 | input | type="number" min={0} max={365} value={lead} | onChange: {(e) => setLead(e.target.value)} |  |
| src/renderer/Purchasing.tsx:243 | select |  <option value="primary">{t("poChoicePrimary")}</option>  <option value="cheapest">{t("poChoiceCheapest")}</option>  | onChange: {(e) => setChoice(e.target.value as typeof choice)} |  |
| src/renderer/Purchasing.tsx:252 | input | inputMode="decimal" value={budget} | onChange: {(e) => setBudget(e.target.value)} |  |
| src/renderer/Purchasing.tsx:260 | button |  {t("poCalculate")}  | onClick: {() => void calculate().catch(fail)} |  |
| src/renderer/Purchasing.tsx:278 | button |  {c.number}  | onClick: {() => onOpen(c.id)} |  |
| src/renderer/Purchasing.tsx:303 | button |  {t("poCreateDraft")}  | onClick: {() => void create(g).catch(fail)} |  |
| src/renderer/Purchasing.tsx:315 | button |  {t("poCreateAll")}  | onClick: {() => void (async () => { for (const g of plan.groups) await create(g); })().catch(fail) } |  |
| src/renderer/Purchasing.tsx:354 | input | aria-label={t("search")} placeholder={t("search")} value={search} | onChange: {(e) => setSearch(e.target.value)} |  |
| src/renderer/ReportBuilderUI.tsx:173 | select |  {reportDatasets.map((d) => ( <option key={d} value={d}> {t(`rbDataset_${d}` as Key)} </option> ))}  | onChange: {(e) => chooseDataset(e.target.value as ReportDataset)} |  |
| src/renderer/ReportBuilderUI.tsx:185 | select |  {reportCharts.map((c) => ( <option key={c} value={c}> {t(`rbChart_${c}` as Key)} </option> ))}  | onChange: {(e) => setChart(e.target.value as typeof chart)} |  |
| src/renderer/ReportBuilderUI.tsx:203 | input | type="checkbox" checked={groupBy.includes(d.key)} | onChange: {() => setGroupBy((g) => toggle(g, d.key, 3))} |  |
| src/renderer/ReportBuilderUI.tsx:216 | input | type="checkbox" checked={measures.includes(m.key)} | onChange: {() => setMeasures((x) => toggle(x, m.key, 6))} |  |
| src/renderer/ReportBuilderUI.tsx:230 | select |  <option value="">{t("rbAll")}</option>  {data.stores.map((s) => ( <option key={s.id} value={s.id}> {s.name} </option> ))}  | onChange: {(e) => setFilters({ ...filters, store: e.target.value })} |  |
| src/renderer/ReportBuilderUI.tsx:243 | select |  <option value="">{t("rbAll")}</option>  {data.suppliers.map((s) => ( <option key={s.id} value={s.id}> {s.name} </option> ))}  | onChange: {(e) => setFilters({ ...filters, supplier: e.target.value }) } |  |
| src/renderer/ReportBuilderUI.tsx:258 | select |  <option value="">{t("rbAll")}</option>  {data.categories.map((c) => ( <option key={c}>{c}</option> ))}  | onChange: {(e) => setFilters({ ...filters, category: e.target.value }) } |  |
| src/renderer/ReportBuilderUI.tsx:272 | select |  <option value="">{t("rbAll")}</option>  {kindOptions.map((k) => ( <option key={k} value={k}> {kindLabel(k)} </option> ))}  | onChange: {(e) => setFilters({ ...filters, kind: e.target.value })} |  |
| src/renderer/ReportBuilderUI.tsx:288 | input | type="date" value={filters.from} | onChange: {(e) => setFilters({ ...filters, from: e.target.value }) } |  |
| src/renderer/ReportBuilderUI.tsx:297 | input | type="date" value={filters.to} | onChange: {(e) => setFilters({ ...filters, to: e.target.value })} |  |
| src/renderer/ReportBuilderUI.tsx:306 | input | value={filters.search} | onChange: {(e) => setFilters({ ...filters, search: e.target.value })} |  |
| src/renderer/ReportBuilderUI.tsx:314 | select |  <option value="">—</option>  {[...groupBy, ...measures].map((k) => ( <option key={k} value={k}> {t((groupBy.includes(k) ? `rbDim_${k}` : `rbM_${k}`) as Key)} </option> ))}  | onChange: {(e) => setSortBy(e.target.value)} |  |
| src/renderer/ReportBuilderUI.tsx:324 | select |  <option value="desc">{t("rbDesc")}</option>  <option value="asc">{t("rbAsc")}</option>  | onChange: {(e) => setDir(e.target.value as typeof dir)} |  |
| src/renderer/ReportBuilderUI.tsx:333 | input | type="number" min={1} max={5000} value={limit} | onChange: {(e) => setLimit(e.target.value)} |  |
| src/renderer/ReportBuilderUI.tsx:343 | button |  {t("rbRun")}  | onClick: {run} |  |
| src/renderer/ReportBuilderUI.tsx:346 | button |  {t("rbExport")}  | onClick: {() => void act("reportExport", { definition: definition() }).catch(fail) } | reportExport |
| src/renderer/ReportBuilderUI.tsx:354 | button |  {t("docPdf")}  | onClick: {() => void act("docPdf", { source: { kind: "builder", definition: definition() }, lang: data.settings.language === "uk" \|\| data.settings.language === "en" ? data.settings.language : "ru", }).catch(fail) } | docPdf |
| src/renderer/ReportBuilderUI.tsx:369 | input | className="view-name" aria-label={t("rbViewName")} placeholder={t("rbViewName")} value={viewName} maxLength={200} | onChange: {(e) => setViewName(e.target.value)} |  |
| src/renderer/ReportBuilderUI.tsx:377 | button |  {t("rbSaveView")}  | onClick: {() => void act<ReportView[]>("reportViewSave", { name: viewName.trim(), definition: definition(), }) .then(setViews) .catch(fail) } | reportViewSave |
| src/renderer/ReportBuilderUI.tsx:396 | button |  {t("rbLoad")} : {v.name}  | onClick: {() => { const d = v.definition; setDataset(d.dataset); setGroupBy(d.groupBy); setMeasures(d.measures); setFilters({ ...noFilters, ...d.filters } as Filters); setSortBy(d.sort?.by ?? ""); setDir(d.sort?.dir ?? "desc"); setLimit(String(d.limit)); setChart(d.chart); setViewName(v.name); setResult(null); }} |  |
| src/renderer/ReportBuilderUI.tsx:413 | button | × | onClick: {() => void act<ReportView[]>("reportViewDelete", { id: v.id }) .then(setViews) .catch(fail) } | reportViewDelete |
| src/renderer/RuleEditor.tsx:68 | select |  {children}  | onChange: {(e) => onChange(e.target.value)} |  |
| src/renderer/RuleEditor.tsx:136 | input | aria-label={t("f_value")} placeholder={ wordList.includes(node.op) ? t("ruleWordsHint") : t("f_value") } value={node.value ?? ""} | onChange: {(e) => patch({ value: e.target.value })} |  |
| src/renderer/RuleEditor.tsx:145 | input | aria-label={t("f_to")} placeholder={t("f_to")} value={node.value2 ?? ""} | onChange: {(e) => patch({ value2: e.target.value })} |  |
| src/renderer/RuleEditor.tsx:156 | input | type="checkbox" checked={usesColumn} | onChange: {(e) => e.target.checked ? patch({ valueField: headers[0] ?? "", value: undefined }) : patch({ valueField: undefined, value: "" }) } |  |
| src/renderer/RuleEditor.tsx:210 | input | type="checkbox" checked={!!node.matchCase} | onChange: {(e) => patch({ matchCase: e.target.checked })} |  |
| src/renderer/RuleEditor.tsx:219 | input | type="checkbox" checked={!!node.not} | onChange: {(e) => patch({ not: e.target.checked \|\| undefined })} |  |
| src/renderer/RuleEditor.tsx:226 | button |  {t("ruleRemove")}  | onClick: {onRemove} |  |
| src/renderer/RuleEditor.tsx:268 | input | type="checkbox" checked={!!node.not} | onChange: {(e) => onChange({ ...node, not: e.target.checked \|\| undefined }) } |  |
| src/renderer/RuleEditor.tsx:278 | button |  {t("ruleRemove")}  | onClick: {onRemove} |  |
| src/renderer/RuleEditor.tsx:307 | button |  {t("ruleAddCond")}  | onClick: {() => onChange({ ...node, rules: [...node.rules, newCond(headers[0])] }) } |  |
| src/renderer/RuleEditor.tsx:316 | button |  {t("ruleAddGroup")}  | onClick: {() => onChange({ ...node, rules: [...node.rules, emptyGroup()] }) } |  |
| src/renderer/Stock.tsx:45 | form |  {error && ( <p className="error-text" role="alert"> {error} </p> )}  <p> <strong>{balance.name}</strong> · {balance.storeName} ·{" "} {t("stAvailable")}: {quantity(balance.available)}{" "} {t(balance.unit as Key)} </p>  <div className="form-grid"> <Field label={t("quantity")}> <input name="qty" inputMode="decimal" defaultValue="1" required /> </Field> <Field label={t("stCustomer")}> <input name="customer" maxLength={200} /> </Field> <Field label={t("stUntil")}> <input name="until" type="date" /> </Field> <Field label={t("stNote")}> <input name="note" maxLength={1000} /> </Field> </div>  <div  | onSubmit: {(e) => { void save(e).catch((err) => setError(err instanceof Error ? err.message : String(err)), ); }} | cancel |
| src/renderer/Stock.tsx:64 | input | name="qty" inputMode="decimal" defaultValue="1" required |  |  |
| src/renderer/Stock.tsx:67 | input | name="customer" maxLength={200} |  |  |
| src/renderer/Stock.tsx:70 | input | name="until" type="date" |  |  |
| src/renderer/Stock.tsx:73 | input | name="note" maxLength={1000} |  |  |
| src/renderer/Stock.tsx:77 | button |  {t("cancel")}  | onClick: {close} | cancel |
| src/renderer/Stock.tsx:80 | button |  {t("stReserve")}  |  |  |
| src/renderer/Stock.tsx:107 | input | type="checkbox" checked={all} | onChange: {(e) => setAll(e.target.checked)} |  |
| src/renderer/Stock.tsx:155 | button |  {t("stRelease")}  | onClick: {() => void (async () => { if (!(await confirm(t("stReleaseConfirm")))) return; await act("reservationRelease", { id: r.id }); })().catch(swallow) } | reservationRelease |
| src/renderer/Stock.tsx:225 | select |  <option value="">{t("stAllStores")}</option>  {data.stores.map((s) => ( <option key={s.id} value={s.id}> {s.name} </option> ))}  | onChange: {(e) => { setStore(e.target.value); setLimit(50); }} |  |
| src/renderer/Stock.tsx:240 | select |  <option value="">{t("stAllKinds")}</option>  {movementKinds.map((k) => ( <option key={k} value={k}> {t(k)} </option> ))}  | onChange: {(e) => { setKind(e.target.value); setLimit(50); }} |  |
| src/renderer/Stock.tsx:255 | input | aria-label={t("stFindProduct")} placeholder={t("stFindProduct")} value={query} | onChange: {(e) => setQuery(e.target.value)} |  |
| src/renderer/Stock.tsx:261 | select |  <option value="">{t("stAllProducts")}</option>  {found.map((p) => ( <option key={p.id} value={p.id}> {p.sku} · {p.name} </option> ))}  {product && !found.some((p) => p.id === product) && ( <option value={product}>…</option> )}  | onChange: {(e) => { setProduct(e.target.value); setLimit(50); }} |  |
| src/renderer/Stock.tsx:311 | button |  {t("stMore")}  | onClick: {() => setLimit((n) => Math.min(n + 50, 1000))} |  |
| src/renderer/Stock.tsx:393 | button |  {t("stMakePrimary")}  | onClick: {() => void act<ProductSupplierRow[]>("productSupplierSave", { product: r.product, supplier: r.supplier, code: r.code, price: r.price, moq: r.moq, pack: r.pack, leadDays: r.leadDays, note: r.note, primary: true, }) .then(setRows) .catch(fail) } | productSupplierSave |
| src/renderer/Stock.tsx:415 | button |  {t("stRemove")}  | onClick: {() => void act<ProductSupplierRow[]>("productSupplierDelete", { product: r.product, supplier: r.supplier, }) .then(setRows) .catch(fail) } | productSupplierDelete |
| src/renderer/Stock.tsx:433 | form |  <div className="form-grid"> <Field label={t("supplier")}> <select name="supplier" required defaultValue=""> <option value="" disabled> — </option> {suppliers.map((s) => ( <option key={s.id} value={s.id}> {s.name} </option> ))} </select> </Field> <Field label={t("stSupplierCode")}> <input name="code" maxLength={100} /> </Field> <Field label={t("stSupplierPrice")}> <input name="price" inputMode="decimal" /> </Field> <Field label={t("stMoq")}> <input name="moq" inputMode="decimal" /> </Field> <Field label={t("stLeadDays")}> <input name="leadDays" type="number" min={0} max={3650} /> </Field> <lab | onSubmit: {(e) => { setError(""); void save(e).catch((err) => setError(err instanceof Error ? err.message : String(err)), ); }} |  |
| src/renderer/Stock.tsx:444 | select |  <option value="" disabled> — </option>  {suppliers.map((s) => ( <option key={s.id} value={s.id}> {s.name} </option> ))}  |  |  |
| src/renderer/Stock.tsx:456 | input | name="code" maxLength={100} |  |  |
| src/renderer/Stock.tsx:459 | input | name="price" inputMode="decimal" |  |  |
| src/renderer/Stock.tsx:462 | input | name="moq" inputMode="decimal" |  |  |
| src/renderer/Stock.tsx:465 | input | name="leadDays" type="number" min={0} max={3650} |  |  |
| src/renderer/Stock.tsx:468 | input | name="primary" type="checkbox" |  |  |
| src/renderer/Stock.tsx:472 | button |  {t("stSaveSupplier")}  |  |  |
| src/renderer/Stock.tsx:477 | summary | {t("stPriceHistory")} |  |  |
| src/renderer/SystemPanel.tsx:40 | button |  {t("integrityCheck")}  | onClick: {() => { void act<IntegrityReport>("integrityCheck") .then(setReport) .catch((e) => setError(String(e))); }} | integrityCheck |
| src/renderer/SystemPanel.tsx:69 | summary | {t("tablesTitle")} |  |  |
| src/renderer/SystemPanel.tsx:80 | button |  {t("close")}  | onClick: {() => setReport(null)} |  |
| src/renderer/Transfer.tsx:414 | button |  {t(k)}  | onClick: {() => setStep(i)} |  |
| src/renderer/Transfer.tsx:438 | select |  <option value="">— {t("tfPickTemplate")} —</option>  {templates.map((tpl) => ( <option key={tpl.name}>{tpl.name}</option> ))}  | onChange: {(e) => setPicked(e.target.value)} |  |
| src/renderer/Transfer.tsx:448 | button |  {t("tfLoadTemplate")}  | onClick: {() => { const tpl = templates.find((x) => x.name === picked); if (!tpl) return; loadDef(tpl.def); setTemplateName(tpl.name); }} |  |
| src/renderer/Transfer.tsx:459 | button |  {t("tfDeleteTemplate")}  | onClick: {() => guard(async () => { if (!(await confirm(`${t("tfDeleteTemplate")}: ${picked}?`))) return; await act("transferTemplateDelete", { name: picked }); setPicked(""); await refreshTemplates(); }) } | transferTemplateDelete |
| src/renderer/Transfer.tsx:473 | input | aria-label={t("tfTemplateName")} placeholder={t("tfTemplateName")} value={templateName} | onChange: {(e) => setTemplateName(e.target.value)} |  |
| src/renderer/Transfer.tsx:479 | button |  {t("tfSaveTemplate")}  | onClick: {() => guard(saveTemplate)} |  |
| src/renderer/Transfer.tsx:490 | button |  {t("tfChooseSources")}  | onClick: {() => guard(() => addFiles("source"))} |  |
| src/renderer/Transfer.tsx:498 | button |  {t("tfClose")}  | onClick: {() => { if (session) void window.storeflow.call("transferClose", { session }); setSession(""); setSources([]); setTarget(null); setRows([]); invalidate(); }} | transferClose |
| src/renderer/Transfer.tsx:552 | input | type="radio" name="mode" checked={mode === m} | onChange: {() => { setMode(m); invalidate(); }} |  |
| src/renderer/Transfer.tsx:567 | button |  {t("tfChooseTarget")}  | onClick: {() => guard(() => addFiles("target"))} |  |
| src/renderer/Transfer.tsx:574 | button |  {t("tfRemoveFile")}  | onClick: {() => { setTarget(null); invalidate(); }} |  |
| src/renderer/Transfer.tsx:602 | select |  <option value="">—</option>  {sourceHeaders.map((h) => ( <option key={h}>{h}</option> ))}  | onChange: {(e) => setKeys( keys.map((x, j) => j === i ? { ...x, source: e.target.value } : x, ), ) } |  |
| src/renderer/Transfer.tsx:619 | select |  <option value="">—</option>  {targetHeaders.map((h) => ( <option key={h}>{h}</option> ))}  | onChange: {(e) => setKeys( keys.map((x, j) => j === i ? { ...x, target: e.target.value } : x, ), ) } |  |
| src/renderer/Transfer.tsx:635 | button |  {t("ruleRemove")}  | onClick: {() => setKeys(keys.filter((_, j) => j !== i))} |  |
| src/renderer/Transfer.tsx:642 | button |  {t("tfAddKey")}  | onClick: {() => setKeys([ ...keys, { source: sourceHeaders[0] ?? "", target: targetHeaders[0] ?? "", }, ]) } |  |
| src/renderer/Transfer.tsx:657 | select |  <option value="useSource"> {t("tfConflictUseSource")} </option>  <option value="keepTarget"> {t("tfConflictKeepTarget")} </option>  <option value="skipRow">{t("tfConflictSkipRow")}</option>  <option value="fail">{t("tfConflictFail")}</option>  | onChange: {(e) => setConflict(e.target.value as typeof conflict) } |  |
| src/renderer/Transfer.tsx:674 | input | type="checkbox" checked={skipEmpty} | onChange: {(e) => setSkipEmpty(e.target.checked)} |  |
| src/renderer/Transfer.tsx:686 | input | placeholder={t("tfProvenance")} value={provenance} | onChange: {(e) => setProvenance(e.target.value)} |  |
| src/renderer/Transfer.tsx:694 | select |  <option value="">—</option>  {rows.map((r) => ( <option key={r.target}>{r.target}</option> ))}  | onChange: {(e) => setSplitBy(e.target.value)} |  |
| src/renderer/Transfer.tsx:706 | select |  <option value="skip">{t("tfRowErrorSkip")}</option>  <option value="fail">{t("tfRowErrorFail")}</option>  | onChange: {(e) => setOnRowError(e.target.value as typeof onRowError) } |  |
| src/renderer/Transfer.tsx:723 | button |  {t("tfSuggest")}  | onClick: {() => guard(suggest)} |  |
| src/renderer/Transfer.tsx:729 | button |  {t("tfAddColumn")}  | onClick: {() => setRows([ ...rows, { target: "", kind: "source", value: sourceHeaders[0] ?? "", type: "text", decimals: "", dateFormat: "", }, ]) } |  |
| src/renderer/Transfer.tsx:772 | input | aria-label={t("tfTargetColumn")} value={r.target} | onChange: {(e) => set({ target: e.target.value })} |  |
| src/renderer/Transfer.tsx:779 | select |  <option value="source">{t("tfFromColumn")}</option>  <option value="expression"> {t("tfFromExpression")} </option>  <option value="constant"> {t("tfFromConstant")} </option>  | onChange: {(e) => set({ kind: e.target.value as ColRow["kind"], value: e.target.value === "source" ? (sourceHeaders[0] ?? "") : "", }) } |  |
| src/renderer/Transfer.tsx:803 | select |  <option value="">—</option>  {sourceHeaders.map((h) => ( <option key={h}>{h}</option> ))}  | onChange: {(e) => set({ value: e.target.value })} |  |
| src/renderer/Transfer.tsx:814 | input | aria-label={t( r.kind === "expression" ? "tfFromExpression" : "tfFromConstant", )} placeholder={ r.kind === "expression" ? "ROUND([Закупка] * 1.15, 2)" : "" } value={r.value} | onChange: {(e) => set({ value: e.target.value })} |  |
| src/renderer/Transfer.tsx:831 | select |  <option value="text">{t("o_text")}</option>  <option value="number">{t("o_number")}</option>  <option value="date">{t("o_date")}</option>  | onChange: {(e) => set({ type: e.target.value as ColRow["type"] }) } |  |
| src/renderer/Transfer.tsx:843 | input | aria-label={t("f_decimals")} className="narrow" type="number" min={0} max={8} placeholder={t("f_decimals")} value={r.decimals} | onChange: {(e) => set({ decimals: e.target.value })} |  |
| src/renderer/Transfer.tsx:855 | input | aria-label={t("f_format")} className="narrow" placeholder="DD.MM.YYYY" value={r.dateFormat} | onChange: {(e) => set({ dateFormat: e.target.value }) } |  |
| src/renderer/Transfer.tsx:887 | button |  {t("ruleRemove")}  | onClick: {() => { setRows(rows.filter((_, j) => j !== i)); invalidate(); }} |  |
| src/renderer/Transfer.tsx:938 | button |  {t("tfRunPlan")}  | onClick: {() => guard(dryRun)} |  |
| src/renderer/Transfer.tsx:953 | summary | {t("tfWarnings")} |  |  |
| src/renderer/Transfer.tsx:963 | button |  {t( k === "changes" ? "tfChanges" : k === "errors" ? "tfErrorsTab" : "tfSkippedTab", )}  | onClick: {() => setPlanTab(k)} |  |
| src/renderer/Transfer.tsx:1011 | input | value={confirmWord} | onChange: {(e) => setConfirmWord(e.target.value)} |  |
| src/renderer/Transfer.tsx:1017 | button |  {t("tfRun")}  | onClick: {() => guard(run)} |  |
| src/renderer/Transfer.tsx:1067 | button |  {t("tfLog")}  | onClick: {() => guard(async () => { setLog(await act<RunLog>("transferRunLog", { id: r.id })); }) } | transferRunLog |
| src/renderer/Transfer.tsx:1077 | button |  {t("tfRollback")}  | onClick: {() => guard(async () => { if (!(await confirm(t("tfRollbackConfirm")))) return; await act("transferRollback", { id: r.id }); setMessage(t("tfRolledBack")); await refreshRuns(); }) } | transferRollback |
| src/renderer/Transfer.tsx:1099 | button |  {t("previous")}  | onClick: {() => setStep(step - 1)} |  |
| src/renderer/Transfer.tsx:1102 | button |  {t("next")}  | onClick: {() => setStep(step + 1)} |  |
| src/renderer/Transfer.tsx:1130 | button |  {t("close")}  | onClick: {() => setLog(null)} |  |
| src/renderer/Transfer.tsx:1178 | select |  {src.info.sheets.map((s) => ( <option key={s.name}>{s.name}</option> ))}  | onChange: {(e) => onSheet(e.target.value)} |  |
| src/renderer/Transfer.tsx:1188 | select |  <option value="auto">{t("autoDetect")}</option>  {[ "utf-8", "windows-1251", "utf-16le", "utf-16be", "ibm866", "koi8-u", ].map((e) => ( <option key={e}>{e}</option> ))}  | onChange: {(e) => setEncoding(e.target.value)} |  |
| src/renderer/Transfer.tsx:1207 | select |  <option value="auto">{t("autoDetect")}</option>  <option value=";">{t("semicolon")}</option>  <option value=",">{t("comma")}</option>  <option value={"\t"}>{t("tabChar")}</option>  <option value="\|">{t("pipe")}</option>  | onChange: {(e) => setDelimiter(e.target.value)} |  |
| src/renderer/Transfer.tsx:1219 | button |  {t("tfReread")}  | onClick: {() => onReread(encoding, delimiter)} |  |
| src/renderer/Transfer.tsx:1227 | button | {t("tfRemoveFile")} | onClick: {onRemove} |  |
| src/renderer/Transfer.tsx:1231 | summary |  {t("previewWarnings")} ( {src.info.warnings.length} ) |  |  |
| src/renderer/Transfer.tsx:1312 | summary | {t("tfSaveReport")} |  |  |
| src/renderer/Transfer.tsx:1314 | button |  {t(label)}  | onClick: {() => void act("transferReport", { id, kind }).catch(() => {}) } | transferReport |
| src/renderer/Transfer.tsx:1355 | button |  {t("tfRollback")}  | onClick: {() => void (async () => { if (!(await confirm(t("tfRollbackConfirm")))) return; await act("transferRollback", { id: result.runId }); setRolled(true); onDone(); })().catch(() => {}) } | transferRollback |
| src/renderer/ui.tsx:94 | button | × | onClick: {close} |  |
| src/renderer/Workbook.tsx:83 | input | aria-label={`${grid.rowNumbers[i]} · ${grid.headers[j]}`} defaultValue={value} key={value} | onBlur: {(e) => { const next = e.target.value; if (next !== value) run(async () => { change( await act<Preview>("excelEdit", { token: preview.token, sheet, row: grid.offset + i, column: j, value: next, }), ); await load(); }); }} | excelEdit |
| src/renderer/Workbook.tsx:115 | button |  {t("previous")}  | onClick: {() => setOffset((v) => Math.max(0, v - 20))} |  |
| src/renderer/Workbook.tsx:121 | button |  {t("next")}  | onClick: {() => setOffset((v) => v + 20)} |  |
| src/renderer/Workbook.tsx:129 | button |  {t("addRow")}  | onClick: {() => run(async () => { change( await act<Preview>("excelAppend", { token: preview.token, sheet, kind: "row", }), ); const nextOffset = Math.floor(grid.count / 20) * 20; setOffset(nextOffset); await load(nextOffset); }) } | excelAppend |
| src/renderer/Workbook.tsx:148 | input | aria-label={t("addColumn")} value={column} placeholder={t("addColumn")} | onChange: {(e) => setColumn(e.target.value)} |  |
| src/renderer/Workbook.tsx:154 | button |  {t("addColumn")}  | onClick: {() => run(async () => { change( await act<Preview>("excelAppend", { token: preview.token, sheet, kind: "column", name: column, }), ); setColumn(""); await load(); }) } | excelAppend |
| src/renderer/Workbook.tsx:177 | input | value={filter} | onChange: {(e) => setFilter(e.target.value)} |  |
| src/renderer/Workbook.tsx:183 | input | type="checkbox" checked={dedup} | onChange: {(e) => setDedup(e.target.checked)} |  |
| src/renderer/Workbook.tsx:190 | select |  <option value="">—</option>  {grid.headers.map((h) => ( <option key={h}>{h}</option> ))}  | onChange: {(e) => setPriceColumn(e.target.value)} |  |
| src/renderer/Workbook.tsx:201 | input | value={percent} | onChange: {(e) => setPercent(e.target.value)} |  |
| src/renderer/Workbook.tsx:208 | button |  {t("export")}  | onClick: {() => run(() => act("excelExport", { token: preview.token, sheet, filter, deduplicate: dedup, priceColumn, pricePercent: Number(percent), }), ) } | excelExport, export |
| src/renderer/Workbook.tsx:228 | select |  <option value="">—</option>  {grid.headers.map((h) => ( <option key={h}>{h}</option> ))}  | onChange: {(e) => setKey(e.target.value)} |  |
| src/renderer/Workbook.tsx:237 | button |  {t("compareTables")}  | onClick: {() => run(() => act("excelCombine", { token: preview.token, sheet, mode: "compare", key, }), ) } | excelCombine |
| src/renderer/Workbook.tsx:252 | button |  {t("mergeTables")}  | onClick: {() => run(() => act("excelCombine", { token: preview.token, sheet, mode: "merge", key, }), ) } | excelCombine |
| src/renderer/WorkflowEditor.tsx:47 | select |  <option value="">—</option>  {rows.map((r) => ( <option key={r.id} value={r.id}> {r.name} · {r.fileName} ·{" "} {r.direction === "download" ? t("cxDownload") : t("cxUpload")} </option> ))}  | onChange: {(e) => onChange(e.target.value)} |  |
| src/renderer/WorkflowEditor.tsx:140 | select |  <option value="">{t("wfNoFolder")}</option>  {folders.map((f) => ( <option key={f.id} value={f.id} title={f.path}> {f.label} — {f.path} </option> ))}  | onChange: {(e) => onChange(e.target.value \|\| null)} |  |
| src/renderer/WorkflowEditor.tsx:152 | button |  {t("wfPickFolder")}  | onClick: {pick} |  |
| src/renderer/WorkflowEditor.tsx:260 | input | value={def.name} maxLength={120} | onChange: {(e) => setDef({ ...def, name: e.target.value })} |  |
| src/renderer/WorkflowEditor.tsx:267 | input | type="checkbox" checked={def.enabled} | onChange: {(e) => setDef({ ...def, enabled: e.target.checked })} |  |
| src/renderer/WorkflowEditor.tsx:278 | select |  {(["manual", "interval", "daily", "folder"] as const).map((k) => ( <option key={k} value={k}> {t(`wfTrigger_${k}` as Key)} </option> ))}  | onChange: {(e) => setTrigger(blankTrigger(e.target.value as Trigger["kind"])) } |  |
| src/renderer/WorkflowEditor.tsx:293 | input | type="number" min={5} max={10080} value={trigger.minutes} | onChange: {(e) => setTrigger({ ...trigger, minutes: Number(e.target.value) }) } |  |
| src/renderer/WorkflowEditor.tsx:307 | input | type="time" value={trigger.time} | onChange: {(e) => setTrigger({ ...trigger, time: e.target.value }) } |  |
| src/renderer/WorkflowEditor.tsx:319 | input | type="checkbox" checked={trigger.weekdays.includes(d)} | onChange: {(e) => setTrigger({ ...trigger, weekdays: e.target.checked ? [...trigger.weekdays, d] : trigger.weekdays.filter((x) => x !== d), }) } |  |
| src/renderer/WorkflowEditor.tsx:347 | input | value={trigger.pattern} maxLength={60} | onChange: {(e) => setTrigger({ ...trigger, pattern: e.target.value }) } |  |
| src/renderer/WorkflowEditor.tsx:382 | select |  <option value="">—</option>  {stepKinds.map((k) => ( <option key={k} value={k}> {t(`wfStep_${k}` as Key)} </option> ))}  | onChange: {(e) => { if (!e.target.value) return; const step = blankStep(e.target.value as StepKind, defaults); setDef((d) => ({ ...d, steps: [...d.steps, step] })); }} |  |
| src/renderer/WorkflowEditor.tsx:400 | button |  {t("wfSave")}  | onClick: {save} |  |
| src/renderer/WorkflowEditor.tsx:403 | button |  {t("wfCancel")}  | onClick: {close} |  |
| src/renderer/WorkflowEditor.tsx:439 | button | ↑ | onClick: {() => onMove(-1)} |  |
| src/renderer/WorkflowEditor.tsx:447 | button | ↓ | onClick: {() => onMove(1)} |  |
| src/renderer/WorkflowEditor.tsx:455 | button | × | onClick: {onRemove} |  |
| src/renderer/WorkflowEditor.tsx:469 | select |  {(["report", "management", "priceList"] as const).map((k) => ( <option key={k} value={k}> {t(`wfWhat_${k}` as Key)} </option> ))}  | onChange: {(e) => { const k = e.target.value; onChange({ what: k === "report" ? { kind: "report", report: "sales" } : k === "management" ? { kind: "management" } : { kind: "priceList", priceKind: "retail" }, format: k === "report" ? step.format : step.format === "csv" ? "xlsx" : step.format, }); }} |  |
| src/renderer/WorkflowEditor.tsx:498 | select |  {exportReports.map((r) => ( <option key={r} value={r}> {t(r as Key)} </option> ))}  | onChange: {(e) => onChange({ what: { kind: "report", report: e.target .value as (typeof exportReports)[number], }, }) } |  |
| src/renderer/WorkflowEditor.tsx:520 | select |  <option value="retail">{t("docRetail")}</option>  <option value="wholesale">{t("docWholesale")}</option>  | onChange: {(e) => onChange({ what: { kind: "priceList", priceKind: e.target.value as "retail" \| "wholesale", }, }) } |  |
| src/renderer/WorkflowEditor.tsx:537 | select |  <option value="xlsx">XLSX</option>  {step.what.kind === "report" && ( <option value="csv">CSV</option> )}  <option value="pdf">PDF</option>  | onChange: {(e) => onChange({ format: e.target.value as "xlsx" \| "csv" \| "pdf" }) } |  |
| src/renderer/WorkflowEditor.tsx:552 | input | type="number" min={0} max={3650} value={step.days} | onChange: {(e) => onChange({ days: Number(e.target.value) })} |  |
| src/renderer/WorkflowEditor.tsx:570 | input | value={step.name} maxLength={80} | onChange: {(e) => onChange({ name: e.target.value })} |  |
| src/renderer/WorkflowEditor.tsx:594 | select |  <option value="">—</option>  {data.stores .filter((s) => s.active) .map((s) => ( <option key={s.id} value={s.id}> {s.name} </option> ))}  | onChange: {(e) => onChange({ store: e.target.value })} |  |
| src/renderer/WorkflowEditor.tsx:609 | select |  {[7, 30, 60, 90].map((d) => ( <option key={d} value={d}> {d} </option> ))}  | onChange: {(e) => onChange({ windowDays: Number(e.target.value) as 7 \| 30 \| 60 \| 90, }) } |  |
| src/renderer/WorkflowEditor.tsx:625 | input | type="number" min={0} max={365} value={step.coverDays} | onChange: {(e) => onChange({ coverDays: Number(e.target.value) }) } |  |
| src/renderer/WorkflowEditor.tsx:636 | select |  <option value="primary">{t("wfChoice_primary")}</option>  <option value="cheapest">{t("wfChoice_cheapest")}</option>  | onChange: {(e) => onChange({ supplierChoice: e.target.value as "primary" \| "cheapest", }) } |  |
| src/renderer/WorkflowEditor.tsx:656 | select |  <option value="">—</option>  {data.suppliers .filter((s) => s.active) .map((s) => ( <option key={s.id} value={s.id}> {s.name} </option> ))}  | onChange: {(e) => onChange({ supplier: e.target.value })} |  |
| src/renderer/WorkflowEditor.tsx:682 | select |  {workflowMetrics.map((m) => ( <option key={m} value={m}> {t(`wfMetric_${m}` as Key)} </option> ))}  | onChange: {(e) => onChange({ metric: e.target.value as (typeof workflowMetrics)[number], }) } |  |
| src/renderer/WorkflowEditor.tsx:698 | select |  {compareOps.map((o) => ( <option key={o} value={o}> {o} </option> ))}  | onChange: {(e) => onChange({ op: e.target.value as (typeof compareOps)[number], }) } |  |
| src/renderer/WorkflowEditor.tsx:714 | input | type="number" min={0} value={step.value} | onChange: {(e) => onChange({ value: Number(e.target.value) })} |  |
| src/renderer/WorkflowEditor.tsx:729 | textarea | rows={2} maxLength={300} value={step.message} | onChange: {(e) => onChange({ message: e.target.value })} |  |
| src/renderer/WorkflowEditor.tsx:737 | select |  <option value="info">{t("wfLevel_info")}</option>  <option value="warn">{t("wfLevel_warn")}</option>  | onChange: {(e) => onChange({ level: e.target.value as "info" \| "warn" }) } |  |
| src/renderer/WorkflowEditor.tsx:755 | select |  {integrationIds.map((c) => ( <option key={c} value={c}> {t(`wfChannel_${c}` as Key)} </option> ))}  | onChange: {(e) => onChange({ channel: e.target.value as "telegram" \| "webhook", }) } |  |
| src/renderer/WorkflowEditor.tsx:771 | select |  <option value="info">{t("wfLevel_info")}</option>  <option value="warn">{t("wfLevel_warn")}</option>  <option value="error">{t("wfLevel_error")}</option>  | onChange: {(e) => onChange({ level: e.target.value as "info" \| "warn" \| "error", }) } |  |
| src/renderer/WorkflowEditor.tsx:786 | textarea | rows={2} maxLength={1000} value={step.message} | onChange: {(e) => onChange({ message: e.target.value })} |  |
| src/renderer/WorkflowEditor.tsx:809 | input | type="number" min={0} max={5} value={step.retries} | onChange: {(e) => onChange({ retries: Number(e.target.value) })} |  |
| src/renderer/WorkflowEditor.tsx:818 | input | type="number" min={5} max={3600} value={step.retryDelaySec} | onChange: {(e) => onChange({ retryDelaySec: Number(e.target.value) }) } |  |