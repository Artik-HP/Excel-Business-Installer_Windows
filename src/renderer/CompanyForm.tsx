import { HelpButton } from "./HoverHelp";
import { GuidedInput, GuidedTextarea } from "./guidance";
import { useEffect, useState } from "react";
import type { CompanyFields, CompanyProfile } from "../shared/documents";
import { Field, useUI, errorText } from "./ui";

const fields = [
  ["name", "docCompanyName"],
  ["legalName", "docLegalName"],
  ["taxId", "docTaxId"],
  ["address", "docAddress"],
  ["phone", "docPhone"],
  ["email", "docEmail"],
  ["site", "docSite"],
  ["bank", "docBank"],
  ["account", "docAccount"],
] as const;

/** Реквизиты и логотип, которые печатаются в шапке каждого документа. */
export function CompanyForm() {
  const { t, act, busy } = useUI();
  const [profile, setProfile] = useState<CompanyProfile | null>(null);
  const [form, setForm] = useState<CompanyFields | null>(null);
  const [error, setError] = useState("");
  /** Профиль из базы; поля формы обновляются только при загрузке и сохранении, но не при смене логотипа. */
  const load = (p: CompanyProfile, fields = true) => {
    setProfile(p);
    if (!fields) return;
    setForm({
      name: p.name,
      legalName: p.legalName,
      taxId: p.taxId,
      address: p.address,
      phone: p.phone,
      email: p.email,
      site: p.site,
      bank: p.bank,
      account: p.account,
      footer: p.footer,
    });
  };
  useEffect(() => {
    void act<CompanyProfile>("companyGet", {})
      .then(load)
      .catch(() => {});
  }, []);
  const run = (
    action: "companySave" | "companyLogo" | "companyLogoClear",
    input: unknown,
  ) =>
    void act<CompanyProfile | null>(action, input)
      .then((p) => {
        setError("");
        // Несохранённые правки полей не теряются, когда выбирают или убирают логотип.
        if (p) load(p, action === "companySave");
      })
      .catch((e) => setError(errorText(e)));
  if (!profile || !form) return null;
  return (
    <section className="panel">
      <p className="footnote">{t("docCompanyHint")}</p>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="form-grid">
        {fields.map(([key, label]) => (
          <Field key={key} label={t(label)}>
            <GuidedInput data-help-key={label} data-help-id="CompanyForm.001"
              value={form[key]}
              maxLength={400}
              onChange={(e) => setForm({ ...form, [key]: e.target.value })}
            />
          </Field>
        ))}
      </div>
      <Field label={t("docFooter")}>
        <GuidedTextarea data-help-id="CompanyForm.002"
          rows={2}
          maxLength={500}
          value={form.footer}
          onChange={(e) => setForm({ ...form, footer: e.target.value })}
        />
      </Field>
      <div className="logo-row">
        <strong>{t("docLogo")}</strong>
        {profile.logo ? (
          <img className="logo-preview" alt="" src={profile.logo} />
        ) : (
          <span className="footnote">{t("docLogoHint")}</span>
        )}
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="CompanyForm.003" disabled={busy} onClick={() => run("companyLogo", {})}>
          {t("docLogoPick")}
        </HelpButton>
        {profile.logo && (
          <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="CompanyForm.004" disabled={busy} onClick={() => run("companyLogoClear", {})}>
            {t("docLogoClear")}
          </HelpButton>
        )}
      </div>
      <div className="toolbar">
        <HelpButton data-help-disabled-reason={(busy) ? "Дождитесь завершения текущей операции." : ""} data-help-id="CompanyForm.005"
          className="primary"
          disabled={busy}
          onClick={() => run("companySave", form)}
        >
          {t("docCompanySave")}
        </HelpButton>
      </div>
    </section>
  );
}
