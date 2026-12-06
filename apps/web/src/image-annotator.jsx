// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { Modal } from "./ui/modal.jsx";
import { tr } from "./i18n.js";
import "./image-annotator.css";

const COLORS = [
  { id: "red", value: "#ef4444", label: "annotator.red" },
  { id: "green", value: "#b8ff5e", label: "annotator.green" },
  { id: "amber", value: "#f59e0b", label: "annotator.amber" },
  { id: "white", value: "#ffffff", label: "annotator.white" },
];

function drawArrow(ctx, x1, y1, x2, y2, color, width) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const head = Math.max(12, width * 4);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6), y2 - head * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6), y2 - head * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
}

function drawShape(ctx, shape, scale = 1) {
  const width = Math.max(2.5, 3.5 * scale);
  if (shape.type === "pen" && shape.points.length > 1) {
    ctx.strokeStyle = shape.color;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(shape.points[0].x * scale, shape.points[0].y * scale);
    for (let i = 1; i < shape.points.length; i += 1) ctx.lineTo(shape.points[i].x * scale, shape.points[i].y * scale);
    ctx.stroke();
  } else if (shape.type === "arrow") {
    drawArrow(ctx, shape.x1 * scale, shape.y1 * scale, shape.x2 * scale, shape.y2 * scale, shape.color, width);
  } else if (shape.type === "text" && shape.text) {
    const fontSize = Math.round(18 * scale);
    ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
    ctx.textBaseline = "top";
    ctx.lineWidth = Math.max(3, 4 * scale);
    ctx.strokeStyle = "rgba(0,0,0,0.75)";
    ctx.strokeText(shape.text, shape.x * scale, shape.y * scale);
    ctx.fillStyle = shape.color;
    ctx.fillText(shape.text, shape.x * scale, shape.y * scale);
  }
}

export function ImageAnnotatorModal({ src, name = "image.png", onSave, onClose }) {
  const canvasRef = useRef(null);
  const imgRef = useRef(null);
  const [loaded, setLoaded] = useState(false);
  const [tool, setTool] = useState("pen");
  const [color, setColor] = useState(COLORS[0].value);
  const [shapes, setShapes] = useState([]);
  const [draft, setDraft] = useState(null);
  const [textDraft, setTextDraft] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      imgRef.current = img;
      setLoaded(true);
    };
    img.src = src;
  }, [src]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!loaded || !canvas || !img) return;
    const maxW = Math.min(720, window.innerWidth - 56);
    const maxH = Math.min(480, window.innerHeight - 240);
    const ratio = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
    const w = Math.max(120, Math.round(img.naturalWidth * ratio));
    const h = Math.max(120, Math.round(img.naturalHeight * ratio));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    for (const shape of shapes) drawShape(ctx, shape, 1);
    if (draft) drawShape(ctx, draft, 1);
  }, [loaded, shapes, draft]);

  function pointOf(event) {
    const rect = canvasRef.current.getBoundingClientRect();
    const scaleX = canvasRef.current.width / rect.width;
    const scaleY = canvasRef.current.height / rect.height;
    return { x: (event.clientX - rect.left) * scaleX, y: (event.clientY - rect.top) * scaleY };
  }

  function onPointerDown(event) {
    if (!loaded) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const pt = pointOf(event);
    if (tool === "text") {
      setTextDraft({ x: pt.x, y: pt.y, value: "" });
      return;
    }
    if (tool === "pen") setDraft({ type: "pen", color, points: [pt] });
    else if (tool === "arrow") setDraft({ type: "arrow", color, x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y });
  }

  function onPointerMove(event) {
    if (!draft) return;
    const pt = pointOf(event);
    if (draft.type === "pen") setDraft((prev) => ({ ...prev, points: [...prev.points, pt] }));
    else if (draft.type === "arrow") setDraft((prev) => ({ ...prev, x2: pt.x, y2: pt.y }));
  }

  function onPointerUp() {
    if (!draft) return;
    setShapes((prev) => [...prev, draft]);
    setDraft(null);
  }

  function commitText(event) {
    event?.preventDefault();
    const val = textDraft?.value?.trim();
    if (val) setShapes((prev) => [...prev, { type: "text", color, x: textDraft.x, y: textDraft.y, text: val }]);
    setTextDraft(null);
  }

  async function save() {
    const img = imgRef.current;
    const canvas = canvasRef.current;
    if (!img || !canvas || saving) return;
    setSaving(true);
    try {
      const out = document.createElement("canvas");
      out.width = img.naturalWidth;
      out.height = img.naturalHeight;
      const ctx = out.getContext("2d");
      ctx.drawImage(img, 0, 0);
      const scale = img.naturalWidth / canvas.width;
      for (const shape of shapes) drawShape(ctx, shape, scale);
      const blob = await new Promise((resolve) => out.toBlob(resolve, "image/png"));
      if (blob) {
        const outName = name.replace(/\.[^.]+$/, "") + "-annotated.png";
        await onSave(new File([blob], outName, { type: "image/png" }));
      }
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      className="image-annotator-modal"
      title={tr("annotator.annotateName", name)}
      actions={[
        { key: "cancel", label: tr("common.cancel"), onClick: onClose, disabled: saving },
        { key: "save", variant: "primary", label: saving ? tr("common.saving") : tr("common.save"), onClick: save, disabled: saving || !loaded || !shapes.length },
      ]}
    >
      <div className="annotator-toolbar">
        <div className="annotator-group" role="radiogroup" aria-label={tr("annotator.tool")}>
          {[["pen", "annotator.draw", "edit"], ["arrow", "annotator.arrow", "arrow-draw"], ["text", "common.text2", "text-tool"]].map(([id, label, icon]) => (
            <button key={id} type="button" role="radio" aria-checked={tool === id} className={tool === id ? "active" : ""} onClick={() => setTool(id)}>
              <AppIcon name={icon} size={14} /><span>{tr(label)}</span>
            </button>
          ))}
        </div>
        <div className="annotator-colors" role="radiogroup" aria-label={tr("api.color")}>
          {COLORS.map((item) => (
            <button key={item.id} type="button" role="radio" aria-checked={color === item.value} aria-label={tr(item.label)} className={`annotator-swatch${color === item.value ? " active" : ""}`} style={{ background: item.value }} onClick={() => setColor(item.value)} />
          ))}
        </div>
        <div className="annotator-group">
          <button type="button" disabled={!shapes.length} onClick={() => setShapes((prev) => prev.slice(0, -1))}>
            <AppIcon name="rewind" size={14} /><span>{tr("annotator.undo")}</span>
          </button>
          <button type="button" disabled={!shapes.length} onClick={() => setShapes([])}>
            <AppIcon name="trash" size={14} /><span>{tr("common.clear")}</span>
          </button>
        </div>
      </div>

      <div className="annotator-stage">
        {!loaded && <span className="annotator-loading">{tr("common.loading")}</span>}
        <canvas
          ref={canvasRef}
          className={`annotator-canvas tool-${tool}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        />
      </div>

      {textDraft && (
        <form className="annotator-text-form" onSubmit={commitText}>
          <input
            type="text"
            value={textDraft.value}
            onChange={(event) => setTextDraft((prev) => ({ ...prev, value: event.target.value }))}
            placeholder={tr("annotator.textPlaceholder")}
            autoFocus
          />
          <button type="submit" className="primary">{tr("annotator.place")}</button>
          <button type="button" onClick={() => setTextDraft(null)}>{tr("common.cancel")}</button>
        </form>
      )}
    </Modal>
  );
}
