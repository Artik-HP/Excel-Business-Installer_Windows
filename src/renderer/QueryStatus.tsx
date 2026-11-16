import { HelpButton } from "./HoverHelp";
import type { QueryState } from "./useQuery";
import { useUI } from "./ui";

export function QueryStatus({ query }: { query: Pick<QueryState<unknown>, "loading" | "error" | "retry"> }) {
  const { t, busy, bannerError } = useUI();
  if (query.loading) return <p role="status">{t("loading")}</p>;
  if (!query.error) return null;
  return <div className="query-error">
    {bannerError !== query.error && <p role="alert" className="error-text">{query.error}</p>}
    <HelpButton data-help-id="QueryStatus.001" type="button" disabled={busy} onClick={query.retry}>{t("anRetry")}</HelpButton>
  </div>;
}
