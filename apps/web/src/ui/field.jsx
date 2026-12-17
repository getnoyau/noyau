// SPDX-License-Identifier: AGPL-3.0-only
import React, { cloneElement, forwardRef, isValidElement, useId } from "react";
import "./primitives.css";

// Label above, help under the label, error under the control; wires id, aria-describedby and aria-invalid.
export function Field({ label, hint = "", error = "", className = "", children }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  const control = isValidElement(children) ? cloneElement(children, { id: children.props.id || id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined }) : children;
  return (
    <div className={`nyp nyp-field${error ? " nyp-invalid" : ""} ${className}`.trim()}>
      <label className="nyp-field-label" htmlFor={children?.props?.id || id}>{label}</label>
      {hint && <small className="nyp-field-hint" id={hintId}>{hint}</small>}
      {control}
      {error && <small className="nyp-field-error" id={errorId} role="alert">{error}</small>}
    </div>
  );
}

export const TextInput = forwardRef(function TextInput({ size = "md", className = "", type = "text", ...rest }, ref) {
  return <input ref={ref} type={type} className={`nyp nyp-input nyp-${size} ${className}`.trim()} {...rest} />;
});

export const TextArea = forwardRef(function TextArea({ className = "", rows = 3, ...rest }, ref) {
  return <textarea ref={ref} rows={rows} className={`nyp nyp-input nyp-textarea ${className}`.trim()} {...rest} />;
});
