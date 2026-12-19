// SPDX-License-Identifier: AGPL-3.0-only
import "./project-budget.css";
import React, { useState, useEffect, useId, useRef } from "react";
import { LOCALE, tr, trCount, trPlural } from "../../i18n.js";
import { AppIcon } from "../../app-icon.jsx";
import { noyauAlert } from "../../dialog-host.jsx";
import { api } from "../../app/api.js";
import { confirmAction } from "../../app/preferences.js";
import { ThreadMenu } from "../../threads/thread-menu.jsx";
import { Button } from "../../ui/button.jsx";
import { Card } from "../../ui/card.jsx";
import { EmptyState } from "../../ui/empty-state.jsx";
import { Field, TextInput } from "../../ui/field.jsx";
import { IconButton } from "../../ui/icon-button.jsx";
import { Switch } from "../../ui/switch.jsx";

function euro(value) {
  return new Intl.NumberFormat(LOCALE, { style: "currency", currency: "EUR", maximumFractionDigits: 2 }).format(Number(value) || 0);
}

// Stats share one narrow row on a phone: no cents from 10,000, compact from a million.
function euroStat(value) {
  if (value < 10_000) return euro(value);
  const options = value < 1_000_000 ? { maximumFractionDigits: 0 } : { notation: "compact", maximumFractionDigits: 1 };
  return new Intl.NumberFormat(LOCALE, { style: "currency", currency: "EUR", ...options }).format(value);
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
  const [rowMenu, setRowMenu] = useState(null);
  const budgetFormRef = useRef(null);
  const categoriesId = useId();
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

  const canWrite = project.access !== "read";
  const canEditItems = project.canEdit !== false;
  const setField = (field) => (event) => {
    const { value } = event.target;
    setFormData((prev) => ({ ...prev, [field]: value }));
  };
  const isEmpty = !items.length && !showAddForm;
  const addLabel = showAddForm ? tr("projects.closeForm") : tr("projects.addSubscriptionExpense");

  return (
    <Card className="project-budget">
      <header className="project-budget-head">
        <div>
          <h3>{tr("projects.budgetSubscriptions")}</h3>
          <p>
            {tr("projects.amountPerMonth", euro(totalMonthly))}
            {items.length ? trCount(items.length, "projects.expense", "projects.expenses") : ""}
          </p>
        </div>
        {canWrite && !isEmpty && (
          <Button
            className="project-budget-add"
            variant={showAddForm ? "secondary" : "primary"}
            icon={<AppIcon name={showAddForm ? "close" : "plus"} size={16} />}
            aria-label={addLabel}
            title={addLabel}
            disabled={loading}
            onClick={() => showAddForm ? closeBudgetForm() : setShowAddForm(true)}
          >
            {addLabel}
          </Button>
        )}
      </header>

      {items.length > 0 && (
        <dl className="project-budget-stats">
          <div>
            <dt>{tr("common.monthly")}</dt>
            <dd title={euro(totalMonthly)}>{euroStat(totalMonthly)}</dd>
            <dd>{tr("projects.estimatedMonth")}</dd>
          </div>
          <div>
            <dt>{tr("common.yearly")}</dt>
            <dd title={euro(totalYearly)}>{euroStat(totalYearly)}</dd>
            <dd>{tr("projects.over12Months")}</dd>
          </div>
          <div>
            <dt>{tr("missions.filterActive")}</dt>
            <dd>{activeItems.length}</dd>
            <dd>
              <span className="project-budget-wide">{subscriptionsCount} {trPlural(subscriptionsCount, "projects.subscription", "projects.subscriptions")} · </span>
              {trCount(recurringCount, "projects.recurring2", "projects.recurringPlural")}
            </dd>
          </div>
        </dl>
      )}

      {showAddForm && (
        <form className="project-budget-form" onSubmit={handleSaveBudget} ref={budgetFormRef}>
          {editingId && <h4>{tr("projects.editExpense")}</h4>}
          <Field label={tr("common.type")} className="project-budget-field-solo">
            <select
              className="nyp nyp-input"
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
          </Field>
          <Field label={tr("common.name")} className="project-budget-field-wide">
            <TextInput placeholder={tr("budget.namePlaceholder")} value={formData.name} onChange={setField("name")} required />
          </Field>
          <Field label={tr("projects.amount")}>
            <TextInput type="number" step="0.01" min="0" placeholder="0.00" value={formData.amount} onChange={setField("amount")} required />
          </Field>
          <Field label={tr("projects.frequency")}>
            <select className="nyp nyp-input" value={formData.cadence} onChange={setField("cadence")}>
              <option value="monthly">{tr("common.monthly")}</option>
              <option value="yearly">{tr("common.yearly")}</option>
              <option value="weekly">{tr("projects.weekly")}</option>
              <option value="once">{tr("projects.oneTime")}</option>
            </select>
          </Field>
          <Field label={tr("projects.category")} className="project-budget-field-wide">
            <TextInput list={categoriesId} placeholder={tr("budget.categoryPlaceholder")} value={formData.category} onChange={setField("category")} />
          </Field>
          <datalist id={categoriesId}>
            <option value="SaaS / API" />
            <option value={tr("projects.hostingCloud")} />
            <option value={tr("budget.catDomains")} />
            <option value={tr("budget.catTools")} />
            <option value={tr("budget.catAi")} />
            <option value={tr("api.other")} />
          </datalist>
          <Field label={tr("projects.billingDay")} className="project-budget-field-solo">
            <TextInput type="number" min="1" max="31" placeholder={tr("budget.billingDayPlaceholder")} value={formData.billingDay} onChange={setField("billingDay")} />
          </Field>
          <Field label={tr("projects.notesOptional")} className="project-budget-field-full">
            <TextInput placeholder={tr("budget.notesPlaceholder")} value={formData.notes} onChange={setField("notes")} />
          </Field>
          <div className="project-budget-form-actions">
            <Button disabled={loading} onClick={closeBudgetForm}>{tr("common.cancel")}</Button>
            <Button type="submit" variant="primary" busy={loading}>{loading ? tr("common.saving") : tr("projects.saveExpense")}</Button>
          </div>
        </form>
      )}

      {items.length > 0 && (
        <ul className="project-budget-list">
          {items.map((item) => {
            const isActive = item.active !== false;
            const isBusy = loading || busyItem === item.id;
            const isConverted = item.cadence === "yearly" || item.cadence === "weekly";
            const aside = !isActive ? tr("common.paused2") : isConverted ? tr("projects.amountPerMonthShort", euro(monthlyEquivalent(item))) : "";
            return (
              <li key={item.id} className={`project-budget-item${isActive ? "" : " is-paused"}`}>
                <Switch
                  checked={isActive}
                  label={item.name}
                  title={isActive ? tr("projects.expenseActiveClickPause") : tr("projects.expensePausedClickResume")}
                  disabled={isBusy || !canWrite}
                  onChange={() => handleToggle(item)}
                />
                <strong className="project-budget-name" title={item.name}>{item.name}</strong>
                <span className="project-budget-amount">
                  {euro(item.amount)} <small>{cadenceLabel(item.cadence)}</small>
                </span>
                <div className="project-budget-sub">
                  <div className="project-budget-meta">
                    <span className="project-budget-kind">{item.kind === "subscription" ? tr("common.subscription") : tr("projects.recurring")}</span>
                    {item.category && <span className="project-budget-category" title={item.category}>{item.category}</span>}
                    {item.billingDay && <span title={tr("projects.billedMonth", item.billingDay)}>{tr("projects.onThe", item.billingDay)}</span>}
                  </div>
                  {aside && <span className="project-budget-aside">{aside}</span>}
                </div>
                {item.notes && <small className="project-budget-notes" title={item.notes}>{item.notes}</small>}
                {canEditItems && (
                  <div className="project-budget-item-actions">
                    <IconButton className="project-budget-wide" label={tr("common.edit2", item.name)} onClick={() => editBudgetItem(item)} disabled={isBusy}><AppIcon name="edit" size={16} /></IconButton>
                    <IconButton className="project-budget-wide" label={tr("common.delete2", item.name)} onClick={() => handleDelete(item)} disabled={isBusy}><AppIcon name="trash" size={16} /></IconButton>
                    <IconButton className="project-budget-more" label={tr("vault.entryActions", item.name)} aria-haspopup="dialog" onClick={(event) => setRowMenu({ item, anchor: event.currentTarget })} disabled={isBusy}><AppIcon name="more" size={18} /></IconButton>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {isEmpty && (
        <EmptyState
          title={tr("projects.noSubscriptionsRecurringExpensesRecorded")}
          action={canWrite && <Button variant="primary" icon={<AppIcon name="plus" size={16} />} onClick={() => setShowAddForm(true)}>{addLabel}</Button>}
        />
      )}

      {rowMenu && (
        <ThreadMenu
          open
          anchor={rowMenu.anchor}
          onClose={() => setRowMenu(null)}
          label={tr("vault.entryActions", rowMenu.item.name)}
          title={rowMenu.item.name}
          groups={[{ id: "expense", label: "", items: [
            { id: "edit", icon: "edit", label: tr("projects.editExpense"), onSelect: () => editBudgetItem(rowMenu.item) },
            { id: "delete", icon: "trash", label: tr("projects.deleteExpense2"), tone: "danger", onSelect: () => handleDelete(rowMenu.item) },
          ] }]}
        />
      )}
    </Card>
  );
}
