// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState, useEffect, useRef } from "react";
import { LOCALE, tr, trCount, trPlural } from "../../i18n.js";
import { AppIcon } from "../../app-icon.jsx";
import { noyauAlert } from "../../dialog-host.jsx";
import { api } from "../../app/api.js";
import { confirmAction } from "../../app/preferences.js";

function euro(value) {
  return new Intl.NumberFormat(LOCALE, { style: "currency", currency: "EUR", maximumFractionDigits: 2 }).format(Number(value) || 0);
}

const MONTHLY_MULTIPLIER = { yearly: 1 / 12, weekly: 4.333, once: 0 };

function monthlyEquivalent(item) {
  return (Number(item.amount) || 0) * (MONTHLY_MULTIPLIER[item.cadence] ?? 1);
}

export function projectMonthlyBudget(project) {
  return (project.budget?.items || [])
    .filter((item) => item.active !== false)
    .reduce((sum, item) => sum + monthlyEquivalent(item), 0);
}

const EMPTY_FORM = {
  name: "",
  amount: "",
  cadence: "monthly",
  kind: "subscription",
  category: "SaaS / API",
  billingDay: "",
  notes: "",
};

export function ProjectBudgetSection({ project, onRefresh }) {
  const [budget, setBudget] = useState(() => project.budget || { items: [] });
  const [loading, setLoading] = useState(false);
  const [busyItem, setBusyItem] = useState("");
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const budgetFormRef = useRef(null);
  const [formData, setFormData] = useState(EMPTY_FORM);

  useEffect(() => {
    if (project.budget) {
      setBudget(project.budget);
    }
  }, [project.budget]);

  const items = budget.items || [];
  const activeItems = items.filter((item) => item.active !== false);
  const totalMonthly = activeItems.reduce((acc, item) => acc + monthlyEquivalent(item), 0);
  const totalYearly = totalMonthly * 12;
  const subscriptionsCount = activeItems.filter((item) => item.kind === "subscription").length;
  const recurringCount = activeItems.filter((item) => item.kind === "recurring").length;

  async function handleToggle(item) {
    setBusyItem(item.id);
    const nextActive = item.active === false;
    setBudget((prev) => ({
      items: (prev.items || []).map((entry) => (entry.id === item.id ? { ...entry, active: nextActive } : entry)),
    }));
    try {
      const res = await api(`/api/projects/${project.id}/budget/items/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ active: nextActive }),
      });
      if (res?.budget) setBudget(res.budget);
      onRefresh?.();
    } catch (err) {
      noyauAlert(err.message);
      setBudget(project.budget || { items: [] });
    } finally {
      setBusyItem("");
    }
  }

  async function handleDelete(item) {
    if (!(await confirmAction(tr("projects.deleteExpense", item.name), { tone: "danger" }))) return;
    setBusyItem(item.id);
    setBudget((prev) => ({
      items: (prev.items || []).filter((entry) => entry.id !== item.id),
    }));
    try {
      const res = await api(`/api/projects/${project.id}/budget/items/${item.id}`, {
        method: "DELETE",
      });
      if (res?.budget) setBudget(res.budget);
      onRefresh?.();
    } catch (err) {
      noyauAlert(err.message);
      setBudget(project.budget || { items: [] });
    } finally {
      setBusyItem("");
    }
  }

  function closeBudgetForm() {
    setShowAddForm(false);
    setEditingId(null);
    setFormData(EMPTY_FORM);
  }

  function editBudgetItem(item) {
    setEditingId(item.id);
    setFormData({
      name: item.name || "",
      amount: String(item.amount ?? ""),
      cadence: item.cadence || "monthly",
      kind: item.kind || "subscription",
      category: item.category || "",
      billingDay: item.billingDay == null ? "" : String(item.billingDay),
      notes: item.notes || "",
    });
    setShowAddForm(true);
    requestAnimationFrame(() => budgetFormRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  }

  async function handleSaveBudget(event) {
    event.preventDefault();
    if (!formData.name.trim() || formData.amount === "" || !Number.isFinite(Number(formData.amount)) || Number(formData.amount) < 0) {
      noyauAlert(tr("projects.pleaseEnterLeastNameAmount"));
      return;
    }
    setLoading(true);
    try {
      const base = `/api/projects/${encodeURIComponent(project.id)}/budget/items`;
      const res = await api(editingId ? `${base}/${encodeURIComponent(editingId)}` : base, {
        method: editingId ? "PATCH" : "POST",
        body: JSON.stringify({
          name: formData.name.trim(),
          amount: Number(formData.amount),
          cadence: formData.cadence,
          kind: formData.kind,
          category: formData.category.trim(),
          billingDay: formData.billingDay ? parseInt(formData.billingDay, 10) : null,
          notes: formData.notes.trim(),
        }),
      });
      if (res?.budget) setBudget(res.budget);
      closeBudgetForm();
      onRefresh?.();
    } catch (err) {
      noyauAlert(err.message);
    } finally {
      setLoading(false);
    }
  }

  const cadenceLabel = (cadence) => {
    switch (cadence) {
      case "monthly": return tr("projects.perMonthShort");
      case "yearly": return tr("projects.perYearShort");
      case "weekly": return tr("projects.perWeekShort");
      case "once": return tr("projects.oneOffShort");
      default: return "";
    }
  };

  return (
    <details className="project-budget">
      <summary>
        <span>{tr("projects.budgetSubscriptions")}</span>
        <small>
          {tr("projects.amountPerMonth", euro(totalMonthly))}
          {items.length ? trCount(items.length, "projects.expense", "projects.expenses") : ""}
        </small>
        <b>›</b>
      </summary>
      <div className="project-budget-body">
        <div className="project-budget-kpis">
          <div className="project-budget-kpi">
            <span className="project-budget-kpi-label">{tr("projects.monthlyCost")}</span>
            <strong className="project-budget-kpi-value">{euro(totalMonthly)}</strong>
            <small>{tr("projects.estimatedMonth")}</small>
          </div>
          <div className="project-budget-kpi">
            <span className="project-budget-kpi-label">{tr("projects.annualProjection")}</span>
            <strong className="project-budget-kpi-value">{euro(totalYearly)}</strong>
            <small>{tr("projects.over12Months")}</small>
          </div>
          <div className="project-budget-kpi">
            <span className="project-budget-kpi-label">{tr("projects.activeBreakdown")}</span>
            <strong className="project-budget-kpi-value">
              {subscriptionsCount} {trPlural(subscriptionsCount, "projects.subscription", "projects.subscriptions")}
            </strong>
            <small>{trCount(recurringCount, "projects.recurring2", "projects.recurringPlural")}</small>
          </div>
        </div>

        {project.access !== "read" && (
          <div className="project-budget-actions">
            <button
              type="button"
              className="project-budget-add-btn"
              disabled={loading}
              onClick={() => showAddForm ? closeBudgetForm() : setShowAddForm(true)}
            >
              <span>{showAddForm ? "−" : "＋"}</span>
              {showAddForm ? tr("projects.closeForm") : tr("projects.addSubscriptionExpense")}
            </button>
          </div>
        )}

        {showAddForm && (
          <form className="project-budget-form" onSubmit={handleSaveBudget} ref={budgetFormRef}>
            {editingId && <strong>{tr("projects.editExpense")}</strong>}
            <div className="budget-form-row">
              <label>
                <span>{tr("common.type")}</span>
                <select
                  value={formData.kind}
                  onChange={(event) => {
                    const nextKind = event.target.value;
                    setFormData((prev) => ({
                      ...prev,
                      kind: nextKind,
                      category: editingId ? prev.category : nextKind === "subscription" ? "SaaS / API" : tr("projects.hostingCloud"),
                    }));
                  }}
                >
                  <option value="subscription">{tr("common.subscription")}</option>
                  <option value="recurring">{tr("projects.recurringExpense")}</option>
                </select>
              </label>

              <label className="flex-2">
                <span>{tr("common.name")}</span>
                <input
                  type="text"
                  placeholder={tr("budget.namePlaceholder")}
                  value={formData.name}
                  onChange={(event) => setFormData({ ...formData, name: event.target.value })}
                  required
                />
              </label>

              <label>
                <span>{tr("projects.amount")}</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  value={formData.amount}
                  onChange={(event) => setFormData({ ...formData, amount: event.target.value })}
                  required
                />
              </label>

              <label>
                <span>{tr("projects.frequency")}</span>
                <select
                  value={formData.cadence}
                  onChange={(event) => setFormData({ ...formData, cadence: event.target.value })}
                >
                  <option value="monthly">{tr("common.monthly")}</option>
                  <option value="yearly">{tr("common.yearly")}</option>
                  <option value="weekly">{tr("projects.weekly")}</option>
                  <option value="once">{tr("projects.oneTime")}</option>
                </select>
              </label>
            </div>

            <div className="budget-form-row">
              <label className="flex-2">
                <span>{tr("projects.category")}</span>
                <input
                  type="text"
                  list="budget-categories-list"
                  placeholder={tr("budget.categoryPlaceholder")}
                  value={formData.category}
                  onChange={(event) => setFormData({ ...formData, category: event.target.value })}
                />
                <datalist id="budget-categories-list">
                  <option value="SaaS / API" />
                  <option value={tr("projects.hostingCloud")} />
                  <option value={tr("budget.catDomains")} />
                  <option value={tr("budget.catTools")} />
                  <option value={tr("budget.catAi")} />
                  <option value={tr("api.other")} />
                </datalist>
              </label>

              <label>
                <span>{tr("projects.billingDay")}</span>
                <input
                  type="number"
                  min="1"
                  max="31"
                  placeholder={tr("budget.billingDayPlaceholder")}
                  value={formData.billingDay}
                  onChange={(event) => setFormData({ ...formData, billingDay: event.target.value })}
                />
              </label>

              <label className="flex-2">
                <span>{tr("projects.notesOptional")}</span>
                <input
                  type="text"
                  placeholder={tr("budget.notesPlaceholder")}
                  value={formData.notes}
                  onChange={(event) => setFormData({ ...formData, notes: event.target.value })}
                />
              </label>
            </div>

            <div className="budget-form-submit-row">
              <button type="submit" className="budget-submit-btn" disabled={loading}>
                {loading ? tr("common.saving") : tr("projects.saveExpense")}
              </button>
              <button
                type="button"
                className="budget-cancel-btn"
                disabled={loading}
                onClick={closeBudgetForm}
              >
                {tr("common.cancel")}
              </button>
            </div>
          </form>
        )}

        <div className="project-budget-list">
          {items.map((item) => {
            const isPaused = item.active === false;
            const isSub = item.kind === "subscription";
            const equiv = monthlyEquivalent(item);
            return (
              <div
                key={item.id}
                className={`project-budget-item ${isPaused ? "paused" : ""}`}
              >
                <button
                  type="button"
                  className={`budget-toggle-btn ${item.active !== false ? "active" : ""}`}
                  onClick={() => handleToggle(item)}
                  disabled={loading || busyItem === item.id || project.access === "read"}
                  title={item.active !== false ? tr("projects.expenseActiveClickPause") : tr("projects.expensePausedClickResume")}
                >
                  <span className="budget-toggle-dot" />
                </button>

                <span className={`budget-kind-badge ${isSub ? "subscription" : "recurring"}`}>
                  {isSub ? tr("common.subscription") : tr("projects.recurring")}
                </span>

                <div className="project-budget-item-main">
                  <div className="project-budget-item-name-row">
                    <strong>{item.name}</strong>
                    {item.category && <span className="budget-category-pill">{item.category}</span>}
                    {item.billingDay && (
                      <span className="budget-day-pill" title={tr("projects.billedMonth", item.billingDay)}>
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ verticalAlign: "-1px", marginRight: "3px" }}>
                          <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                          <line x1="16" y1="2" x2="16" y2="6" />
                          <line x1="8" y1="2" x2="8" y2="6" />
                          <line x1="3" y1="10" x2="21" y2="10" />
                        </svg>
                        {tr("projects.onThe", item.billingDay)}
                      </span>
                    )}
                  </div>
                  {item.notes && <small className="budget-notes">{item.notes}</small>}
                </div>

                <div className="project-budget-item-amount-col">
                  <strong>
                    {euro(item.amount)} <small>{cadenceLabel(item.cadence)}</small>
                  </strong>
                  {item.cadence !== "monthly" && item.cadence !== "once" && (
                    <small className="budget-equiv">{tr("projects.amountPerMonthShort", euro(equiv))}</small>
                  )}
                  {isPaused && <small className="budget-paused-badge">{tr("common.paused2")}</small>}
                </div>

                {project.canEdit !== false && (
                  <div className="project-budget-item-actions">
                    <button type="button" className="project-budget-edit-btn" onClick={() => editBudgetItem(item)} disabled={loading || busyItem === item.id} aria-label={tr("common.edit2", item.name)} title={tr("projects.editExpense")}><AppIcon name="edit" size={15}/></button>
                    <button
                      type="button"
                      className="project-budget-delete-btn"
                      onClick={() => handleDelete(item)}
                      disabled={loading || busyItem === item.id}
                      title={tr("projects.deleteExpense2")}
                      aria-label={tr("common.delete2", item.name)}
                    >
                      ×
                    </button>
                  </div>
                )}
              </div>
            );
          })}

          {!items.length && !showAddForm && (
            <div className="project-empty-budget">
              <span>{tr("projects.noSubscriptionsRecurringExpensesRecorded")}</span>
              {project.access !== "read" && (
                <button
                  type="button"
                  className="project-budget-quick-add"
                  onClick={() => setShowAddForm(true)}
                >
                  {tr("projects.addFirstSubscription")}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </details>
  );
}
