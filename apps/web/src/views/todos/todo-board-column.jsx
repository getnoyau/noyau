// SPDX-License-Identifier: AGPL-3.0-only
import React, { useRef, useState } from "react";
import { tr } from "../../i18n.js";
import { AppIcon } from "../../app-icon.jsx";
import { TodoCardMenu } from "../../todo-card-menu.jsx";
import { Button } from "../../ui/button.jsx";
import { IconButton } from "../../ui/icon-button.jsx";
import { RollingNumber } from "../../ui/rolling-number.jsx";
import { ColumnStateIcon } from "./todo-board-parts.jsx";

const TASK_MAX_LENGTH = 300;

export function CollapsedColumn({ column, count, isOver, isMobileSelected, onExpand }) {
  const isDisabled = column.enabled === false;
  return (
    <button
      type="button"
      data-mobile-selected={isMobileSelected}
      data-drop-status={column.id}
      data-over={isOver || undefined}
      className={`todo-board-column collapsed${isDisabled ? " is-disabled" : ""}`}
      onClick={onExpand}
      title={tr("todos.expand", tr(column.name), isDisabled ? tr("todos.disabled") : "")}
    >
      <ColumnStateIcon kind={column.kind} />
      <RollingNumber value={count} className="task-column-count" />
      <span className="task-column-vertical">{tr(column.name)}</span>
    </button>
  );
}

// Stays open after each task, to type several in a row.
function Composer({ column, text, setText, onSubmit, onClose }) {
  const form = useRef(null);
  return (
    <form
      ref={form}
      className="task-column-composer"
      onSubmit={onSubmit}
      onBlur={(event) => { if (!text.trim() && !form.current?.contains(event.relatedTarget)) onClose(); }}
    >
      <input
        autoFocus
        value={text}
        maxLength={TASK_MAX_LENGTH}
        onChange={(event) => setText(event.target.value)}
        placeholder={tr("todos.newTask", tr(column.name))}
        aria-label={tr("todos.addTask", tr(column.name))}
        onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}
      />
      <div>
        <Button size="sm" onClick={onClose}>{tr("common.cancel")}</Button>
        <Button size="sm" variant="primary" type="submit" disabled={!text.trim()}>{tr("common.add")}</Button>
      </div>
    </form>
  );
}

function ColumnMenu({ column, isFirst, isLast, onRename, onCollapse, onToggleEnabled, onShift, onRemove }) {
  return (
    <TodoCardMenu label={tr("todos.columnOptions")}>
      <button type="button" onClick={onRename}>{tr("common.rename")}</button>
      <button type="button" onClick={onCollapse}>{tr("common.collapse")}</button>
      {column.id !== "todo" && column.id !== "done" && <button type="button" onClick={() => onToggleEnabled(column)}>{column.enabled === false ? tr("todos.enableColumn") : tr("todos.disableColumn")}</button>}
      <button type="button" onClick={() => onShift(column, -1)} disabled={isFirst}>{tr("todos.moveLeft")}</button>
      <button type="button" onClick={() => onShift(column, 1)} disabled={isLast}>{tr("todos.moveRight")}</button>
      {column.kind === "custom" && <button type="button" className="danger" onClick={() => onRemove(column)}>{tr("todos.deleteColumn")}</button>}
    </TodoCardMenu>
  );
}

/** One open column. `menu` holds the ColumnMenu handlers, `composer` the inline add form state. */
export function TodoBoardColumn({ column, count, isOver, isMobileSelected, canAdd, isRenaming, onRename, onStopRename, menu, composer, children }) {
  const [composerAtTop, setComposerAtTop] = useState(false);
  const name = tr(column.name);
  const isDisabled = column.enabled === false;
  const open = (atTop) => { setComposerAtTop(atTop); composer.onOpen(); };
  const form = composer.isOpen && <Composer column={column} text={composer.text} setText={composer.setText} onSubmit={composer.onSubmit} onClose={composer.onClose} />;
  return (
    <section className={`todo-board-column column-${column.kind}${isDisabled ? " is-disabled" : ""}`} data-mobile-selected={isMobileSelected} data-drop-status={column.id} data-over={isOver || undefined} aria-label={name}>
      <header className="task-column-head">
        <ColumnStateIcon kind={column.kind} />
        {isRenaming ? (
          <input
            autoFocus
            className="task-column-rename"
            defaultValue={name}
            onBlur={(event) => onRename(column, event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.target.blur();
              if (event.key === "Escape") onStopRename();
            }}
            aria-label={tr("todos.renameColumn")}
          />
        ) : <h3 onDoubleClick={menu.onRename} title={tr("todos.doubleClickRename")}>{name}</h3>}
        <RollingNumber value={count} className="task-column-count" />
        {isDisabled && <span className="task-column-off">{tr("todos.disabledFeminine")}</span>}
        <span className="task-column-tools">
          {canAdd && <IconButton size="sm" label={tr("todos.add", name)} onClick={() => open(true)}><AppIcon name="plus" size={15} /></IconButton>}
          <ColumnMenu column={column} {...menu} />
        </span>
      </header>
      {composerAtTop && form}
      <div className="task-column-cards">{children}</div>
      {!composerAtTop && form}
      {canAdd && !composer.isOpen && <button type="button" className="task-column-add" onClick={() => open(false)}><AppIcon name="plus" size={14} /><span>{tr("board.addTask")}</span></button>}
    </section>
  );
}
