// SPDX-License-Identifier: AGPL-3.0-only
// "Dépôts Git" settings and the "Depuis un dépôt" picker: per-profile GitHub/GitLab accounts; a saved token is never shown again.
import React, { useCallback, useEffect, useState } from "react";
import "./git-accounts.css";
import { tr, LOCALE } from "./i18n.js";
import { AppIcon } from "./app-icon.jsx";

const PROVIDERS = [
  { id: "github", label: "GitHub", help: "Jeton fine-grained : Contents et Pull requests en lecture-écriture ; Metadata, Actions et Commit statuses en lecture." },
  { id: "gitlab", label: "GitLab", help: "Jeton d'accès personnel avec la portée api : lecture et écriture du dépôt, merge requests et pipelines." },
];
const providerLabel = (id) => PROVIDERS.find((provider) => provider.id === id)?.label || id;
const day = (ms) => (ms ? new Date(ms).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" }) : "");

function ProviderMark({ provider }) {
  return <span className={`gac-mark ${provider}`} aria-hidden="true">{provider === "gitlab" ? "GL" : "GH"}</span>;
}

export default function GitAccountsSettings({ api }) {
  const [accounts, setAccounts] = useState(null);
  const [allowPrivate, setAllowPrivate] = useState(false);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirming, setConfirming] = useState(null);

  const load = useCallback(async () => {
    try {
      const value = await api("/api/git-accounts");
      setAccounts(value.accounts || []); setAllowPrivate(Boolean(value.allowPrivate)); setError("");
    } catch (failure) { setAccounts([]); setError(failure.message); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);

  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const server = form.baseUrl.trim();
      // GitHub: github.com unless a GitHub Enterprise Server address is given.
      const body = { provider: form.provider, token: form.token.trim(), ...(form.provider === "gitlab" ? { baseUrl: server || "https://gitlab.com" } : server ? { baseUrl: server } : {}) };
      const { account } = await api("/api/git-accounts", { method: "POST", body: JSON.stringify(body) });
      setForm(null);
      setNotice(tr("Compte {0} connecté : {1}.", providerLabel(account.provider), account.login));
      await load();
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }
  async function remove(account) {
    if (confirming !== account.id) { setConfirming(account.id); return; }
    setConfirming(null); setNotice("");
    try { await api(`/api/git-accounts/${encodeURIComponent(account.id)}`, { method: "DELETE" }); await load(); } catch (failure) { setError(failure.message); }
  }
  const provider = PROVIDERS.find((item) => item.id === form?.provider);

  return (
    <section className="panel gac">
      <header className="gac-head">
        <div>
          <strong>{tr("Dépôts Git")}</strong>
          <small>{tr("Connecte GitHub ou GitLab avec un jeton pour cloner un dépôt en projet, pousser les branches des agents et ouvrir des PR. Le jeton est chiffré sur le serveur, réservé à ton profil, et n'est plus jamais affiché.")}</small>
        </div>
        {!form && <button type="button" className="gac-primary" onClick={() => { setForm({ provider: "github", token: "", baseUrl: "" }); setNotice(""); }}>{tr("Connecter un compte")}</button>}
      </header>
      {error && <p className="gac-error" role="alert">{error}</p>}
      {notice && <p className="gac-ok" role="status">{notice}</p>}

      {form && (
        <form className="gac-form" onSubmit={submit}>
          <div className="gac-segmented" role="radiogroup" aria-label={tr("Hébergeur")}>
            {PROVIDERS.map((item) => <button key={item.id} type="button" role="radio" aria-checked={form.provider === item.id} className={form.provider === item.id ? "active" : ""} onClick={() => setForm({ ...form, provider: item.id, baseUrl: item.id === form.provider ? form.baseUrl : "" })}><ProviderMark provider={item.id}/>{item.label}</button>)}
          </div>
          <label className="gac-field">{form.provider === "gitlab" ? tr("Adresse du serveur GitLab") : tr("Serveur GitHub Enterprise (facultatif)")}
            <input type="url" inputMode="url" value={form.baseUrl} onChange={(event) => setForm({ ...form, baseUrl: event.target.value })} placeholder={form.provider === "gitlab" ? "https://gitlab.com" : "https://github.com"} autoComplete="off" spellCheck="false" />
            <small>{form.provider === "github" && <>{tr("Vide pour github.com.")}{" "}</>}{allowPrivate ? tr("HTTPS requis ; les serveurs du réseau local sont autorisés sur cette installation.") : tr("HTTPS requis. Les adresses du réseau local sont refusées, sauf si l'administrateur les autorise.")}</small>
          </label>
          <label className="gac-field">{tr("Jeton d'accès")}
            <input type="password" value={form.token} onChange={(event) => setForm({ ...form, token: event.target.value })} autoComplete="off" spellCheck="false" required autoFocus maxLength={400} />
            <small>{tr(provider.help)}</small>
          </label>
          <div className="gac-actions">
            <button type="button" className="gac-ghost" onClick={() => setForm(null)}>{tr("Annuler")}</button>
            <button className="gac-primary" disabled={busy || form.token.trim().length < 8}>{busy ? tr("Vérification…") : tr("Vérifier et enregistrer")}</button>
          </div>
        </form>
      )}

      <div className="gac-list">
        {accounts === null && <p className="gac-empty">{tr("Chargement…")}</p>}
        {accounts?.length === 0 && <p className="gac-empty">{tr("Aucun compte connecté. Les agents utilisent seulement le gh de la machine, s'il est configuré.")}</p>}
        {accounts?.map((account) => (
          <article key={account.id} className="gac-account">
            <ProviderMark provider={account.provider}/>
            <div className="gac-account-main">
              <strong>{account.name && account.name !== account.login ? `${account.name} · ` : ""}@{account.login}</strong>
              <small>{providerLabel(account.provider)} · {account.host}{" · "}<span className="gac-hint">{account.hint}</span>{" · "}{tr("Ajouté le {0}", day(account.createdAt))}</small>
            </div>
            <button type="button" className={confirming === account.id ? "gac-danger confirm" : "gac-danger"} onClick={() => void remove(account)} onBlur={() => setConfirming(null)}>
              {confirming === account.id ? tr("Confirmer la déconnexion") : tr("Déconnecter")}
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}

// New-project source: pick an account, a repository and a branch; the server clones it into a fresh project folder.
export function RepoPicker({ api, onCloned, onCancel, onOpenSettings }) {
  const [accounts, setAccounts] = useState(null);
  const [accountId, setAccountId] = useState("");
  const [query, setQuery] = useState("");
  const [repos, setRepos] = useState(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [repo, setRepo] = useState(null);
  const [branches, setBranches] = useState(null);
  const [branch, setBranch] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api("/api/git-accounts").then((value) => { setAccounts(value.accounts || []); setAccountId(value.accounts?.[0]?.id || ""); }).catch((failure) => { setAccounts([]); setError(failure.message); });
  }, [api]);

  const fetchRepos = useCallback(async (nextPage, search, append) => {
    if (!accountId) return;
    setLoadingRepos(true);
    try {
      const value = await api(`/api/git-accounts/${encodeURIComponent(accountId)}/repos?page=${nextPage}&q=${encodeURIComponent(search)}`);
      setRepos((current) => (append ? [...(current || []), ...(value.repos || [])] : value.repos || []));
      setPage(nextPage); setHasMore(Boolean(value.hasMore)); setError("");
    } catch (failure) { setError(failure.message); if (!append) setRepos([]); }
    finally { setLoadingRepos(false); }
  }, [api, accountId]);
  useEffect(() => {
    setRepo(null); setBranches(null);
    const timer = setTimeout(() => { void fetchRepos(1, query.trim(), false); }, query ? 280 : 0);
    return () => clearTimeout(timer);
  }, [fetchRepos, query]);

  function choose(item) {
    setRepo(item); setName(item.name); setBranch(item.defaultBranch || ""); setBranches(null); setError("");
    api(`/api/git-accounts/${encodeURIComponent(accountId)}/branches?repo=${encodeURIComponent(item.path)}`)
      .then((value) => { setBranches(value.branches || []); setBranch((current) => current || value.defaultBranch || value.branches?.[0]?.name || ""); })
      .catch((failure) => { setBranches([]); setError(failure.message); });
  }
  async function clone(event) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const { project } = await api(`/api/git-accounts/${encodeURIComponent(accountId)}/clone`, { method: "POST", body: JSON.stringify({ repo: repo.path, branch: branch || undefined, name: name.trim() || repo.name }) });
      onCloned(project);
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }

  if (accounts === null) return <p className="gac-empty">{tr("Chargement…")}</p>;
  if (!accounts.length) return (
    <div className="gac-picker">
      <div className="gac-empty-state">
        <span className="gac-empty-icon" aria-hidden="true"><AppIcon name="branch" size={22}/></span>
        <b>{tr("Aucun compte Git connecté")}</b>
        <p>{tr("Connecte un compte GitHub ou GitLab pour cloner un de tes dépôts. Le jeton reste chiffré sur cette machine.")}</p>
      </div>
      {error && <p className="gac-error" role="alert">{error}</p>}
      <div className="gac-actions"><button type="button" className="ny-btn" onClick={onCancel}>{tr("Annuler")}</button>{onOpenSettings && <button type="button" className="ny-btn ny-btn--primary" onClick={onOpenSettings}>{tr("Connecter un compte")}</button>}</div>
    </div>
  );
  const account = accounts.find((item) => item.id === accountId);
  return (
    <form className="gac-picker" onSubmit={clone}>
      {accounts.length > 1 && (
        <label className="gac-field">{tr("Compte")}
          <select value={accountId} onChange={(event) => { setAccountId(event.target.value); setQuery(""); }}>
            {accounts.map((item) => <option key={item.id} value={item.id}>{providerLabel(item.provider)} · @{item.login} ({item.host})</option>)}
          </select>
        </label>
      )}
      {accounts.length === 1 && <p className="gac-account-line"><ProviderMark provider={account.provider}/><span>@{account.login} · {account.host}</span></p>}
      <label className="gac-field">{tr("Dépôt")}
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("Chercher un dépôt")} autoComplete="off" spellCheck="false" autoFocus />
      </label>
      <div className="gac-repos" role="listbox" aria-label={tr("Dépôts")}>
        {repos?.map((item) => (
          <button key={item.path} type="button" role="option" aria-selected={repo?.path === item.path} className={repo?.path === item.path ? "active" : ""} onClick={() => choose(item)}>
            <span className="gac-repo-line"><b>{item.path}</b>{item.private && <span className="gac-pill">{tr("Privé")}</span>}</span>
            {item.description && <small>{item.description}</small>}
          </button>
        ))}
        {repos?.length === 0 && !loadingRepos && <p className="gac-empty">{query ? tr("Aucun dépôt ne correspond.") : tr("Aucun dépôt accessible avec ce jeton.")}</p>}
        {loadingRepos && <p className="gac-empty">{tr("Chargement…")}</p>}
        {hasMore && !loadingRepos && <button type="button" className="gac-more" onClick={() => void fetchRepos(page + 1, query.trim(), true)}>{tr("Plus de dépôts")}</button>}
      </div>
      {repo && (
        <div className="gac-clone-fields">
          <label className="gac-field">{tr("Branche")}
            <select value={branch} onChange={(event) => setBranch(event.target.value)} disabled={!branches}>
              {!branches && <option value={branch}>{branch || tr("Chargement…")}</option>}
              {branches?.map((item) => <option key={item.name} value={item.name}>{item.name}{item.default ? ` · ${tr("par défaut")}` : ""}{item.protected ? ` · ${tr("protégée")}` : ""}</option>)}
            </select>
          </label>
          <label className="gac-field">{tr("Nom du projet")}
            <input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required />
          </label>
        </div>
      )}
      <p className="form-hint">{tr("Noyau clone le dépôt dans un nouveau dossier de projet. Le jeton reste sur le serveur : il n'est écrit ni dans le dépôt, ni dans l'adresse distante, ni dans l'environnement des agents.")}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="gac-actions">
        <button type="button" className="ny-btn" onClick={onCancel}>{tr("Annuler")}</button>
        <button type="submit" className="ny-btn ny-btn--primary" aria-busy={busy || undefined} disabled={!repo || busy || !branches}>{busy ? tr("Clonage…") : tr("Cloner le dépôt")}</button>
      </div>
    </form>
  );
}
