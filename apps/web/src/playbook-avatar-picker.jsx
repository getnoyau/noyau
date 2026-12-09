// SPDX-License-Identifier: AGPL-3.0-only
// The brand account form's avatar and banner source: a preview at each network's crops, the project's images, or an upload.
import React, { useCallback, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { ProjectImage } from "./app/project-icons.jsx";
import { ImageCandidateGrid } from "./ui/image-candidate-grid.jsx";
import { toBase64 } from "./vault-bytes.js";
import { accountPlan } from "../../../packages/shared/social-account.js";

const UPLOAD_TYPES = "image/png,image/jpeg,image/webp,image/svg+xml";
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
const DEFAULT_SOURCE = "docs/brand/logo-dark.svg";
// The renderer's brand name color, on the brand background whatever the theme.
const BANNER_INK = "#f4f7f2";
const percent = (part, whole) => `${(part / whole) * 100}%`;

// The banner as the renderer draws it (apps/server/social-assets.js): logo and brand in the safe area, an accent line below.
function BannerPreview({ banner, src, brand, accent, background }) {
  const safe = banner.safe || banner;
  const mark = safe.height * 0.62;
  const left = (banner.width - safe.width) / 2 + safe.width * 0.08;
  return <div className="pb-avatar-banner" style={{ aspectRatio: `${banner.width} / ${banner.height}`, background, "--pb-accent": accent, "--pb-ink": BANNER_INK }} data-testid="pb-avatar-banner">
    <span className="pb-avatar-safe" style={{ left: percent((banner.width - safe.width) / 2, banner.width), top: percent((banner.height - safe.height) / 2, banner.height), width: percent(safe.width, banner.width), height: percent(safe.height, banner.height) }} />
    <span className="pb-avatar-banner-mark" style={{ left: percent(left, banner.width), height: percent(mark, banner.height), width: percent(mark, banner.width) }}><ProjectImage src={src} alt="" /></span>
    <span className="pb-avatar-banner-name" style={{ left: percent(left + mark * 1.35, banner.width), fontSize: `${(safe.height * 0.3 / banner.width) * 100}cqw` }}>{brand}</span>
  </div>;
}

export function AvatarPicker({ api, projectId, playbookId, network, values, field, initial, error, onChange }) {
  const [isBrowsing, setIsBrowsing] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const fileRef = useRef(null);
  const value = values.avatar || DEFAULT_SOURCE;
  const base = `/api/projects/${encodeURIComponent(projectId)}/playbooks/form/${encodeURIComponent(playbookId)}`;
  const srcOf = useCallback((source) => `${base}/source?path=${encodeURIComponent(source)}`, [base]);
  const load = useCallback((offset, search) => api(`${base}/sources?${new URLSearchParams({ offset: String(offset), limit: "30", ...(search ? { search } : {}) })}`), [api, base]);
  const plan = accountPlan(network, values);
  const { accent, background, banner } = plan.assets;
  const src = srcOf(value);
  const id = `pb-account-${field.id}`;
  const name = value === DEFAULT_SOURCE ? tr("playbooks.avatarNoyauLogo") : value.split("/").pop();

  async function upload(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) { setUploadError(tr("playbooks.avatarTooLarge")); return; }
    setIsUploading(true); setUploadError("");
    try {
      const reply = await api(`${base}/source`, { method: "POST", body: JSON.stringify({ name: file.name, mime: file.type, data: toBase64(await file.arrayBuffer()) }) });
      onChange(field.id, reply.path);
      setIsBrowsing(false);
    } catch (failure) { setUploadError(failure.message); } finally { setIsUploading(false); }
  }

  const help = uploadError || error || "";
  return <div className="pb-account-field wide pb-avatar" role="group" aria-labelledby={`${id}-label`} aria-describedby={`${id}-help`} data-testid="pb-avatar-picker">
    <span id={`${id}-label`}>{field.label}<small>{tr("playbooks.optional")}</small></span>
    <div className="pb-avatar-preview">
      <div className="pb-avatar-crops">
        <figure><span className="pb-avatar-crop" style={{ background }}><ProjectImage src={src} alt={tr("playbooks.avatarSquare")} /></span><figcaption>{tr("playbooks.avatarSquare")}</figcaption></figure>
        <figure><span className="pb-avatar-crop is-round" style={{ background }}><ProjectImage src={src} alt={tr("playbooks.avatarRound")} /></span><figcaption>{tr("playbooks.avatarRound")}</figcaption></figure>
      </div>
      {banner && <figure className="pb-avatar-banner-figure"><BannerPreview banner={banner} src={src} brand={plan.brand} accent={accent} background={background} /><figcaption>{tr("playbooks.avatarBanner", plan.label)}</figcaption></figure>}
    </div>
    <div className="pb-avatar-bar">
      <span className="pb-avatar-name" title={value} data-testid="pb-avatar-name">{name}</span>
      <div className="pb-avatar-actions">
        <button type="button" className="ghost" onClick={() => setIsBrowsing(!isBrowsing)} aria-expanded={isBrowsing} data-testid="pb-avatar-change"><AppIcon name={isBrowsing ? "close" : "image"} size={14} />{isBrowsing ? tr("common.close") : tr("projects.change")}</button>
        <button type="button" className="ghost" onClick={() => fileRef.current?.click()} disabled={isUploading} data-testid="pb-avatar-upload"><AppIcon name="paperclip" size={14} />{isUploading ? tr("common.loading") : tr("playbooks.avatarUpload")}</button>
        {initial && value !== initial && <button type="button" className="ghost" onClick={() => onChange(field.id, initial)} data-testid="pb-avatar-reset"><AppIcon name="refresh" size={14} />{tr("playbooks.avatarProjectLogo")}</button>}
        <input ref={fileRef} type="file" accept={UPLOAD_TYPES} hidden onChange={upload} data-testid="pb-avatar-file" />
      </div>
    </div>
    {isBrowsing && <ImageCandidateGrid load={load} srcOf={(image) => srcOf(image.path)} selected={value} onSelect={(path) => onChange(field.id, path)} />}
    <small id={`${id}-help`} className={help ? "pb-field-error" : "pb-muted"} role={help ? "alert" : undefined}>{help || tr("playbooks.avatarHelp")}</small>
  </div>;
}
