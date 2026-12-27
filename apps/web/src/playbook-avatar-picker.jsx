// SPDX-License-Identifier: AGPL-3.0-only
// The brand account form's avatar and banner: a preview at each network's crops, then the sources: the project's images,
// an upload, the avatars and banners already made for the project, or three generated variants.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { ProjectImage } from "./app/project-icons.jsx";
import { ImageCandidateGrid } from "./ui/image-candidate-grid.jsx";
import { toBase64 } from "./vault-bytes.js";
import { aiError, useMounted } from "./playbook-bio-writer.jsx";
import { textWidth } from "../../../packages/shared/social-banner.js";
import { accountPlan, isFinishedAsset, NETWORKS } from "../../../packages/shared/social-account.js";

const UPLOAD_TYPES = "image/png,image/jpeg,image/webp,image/svg+xml";
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
const DEFAULT_SOURCE = "docs/brand/logo-dark.svg";
// The renderer's brand name color, on the brand background whatever the theme.
const BANNER_INK = "#f4f7f2";
const PICTURE_POLL_MS = 3000;
// Share of the safe area the preview's logo and name may take, from the logo's left edge.
const PREVIEW_ROW = 0.78;
const percent = (part, whole) => `${(part / whole) * 100}%`;
const fileName = (value) => String(value || "").split("/").pop();

// True when the logo fills its own square (opaque edges): shown cropped, as the renderer does, so no square frame
// shows inside the round crop.
function useFramed(src) {
  const [framed, setFramed] = useState(false);
  const measure = useCallback((event) => {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 50; canvas.height = 50;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(event.currentTarget, 0, 0, 50, 50);
      const alpha = (x, y) => context.getImageData(x, y, 1, 1).data[3];
      setFramed([alpha(1, 25), alpha(48, 25), alpha(25, 1), alpha(25, 48)].every((value) => value > 200));
    } catch { setFramed(false); }
  }, []);
  useEffect(() => setFramed(false), [src]);
  return [framed, measure];
}

// The avatar inside one crop: a finished image fills it, a logo sits inside the circle's safe area.
function Crop({ src, round, finished, background, label, onLoad, framed }) {
  return <figure>
    <span className={`pb-avatar-crop ${round ? "is-round" : ""} ${finished ? "is-fill is-finished" : framed ? "is-fill" : ""}`} style={{ backgroundColor: background }}>
      <ProjectImage src={src} alt={label} onLoad={onLoad} />
    </span>
    <figcaption>{label}</figcaption>
  </figure>;
}

// Where the network covers the banner (its safe area outside, the avatar over it), drawn over the preview.
function BannerGuides({ banner }) {
  const safe = banner.safe || banner;
  const overlap = banner.overlap;
  return <>
    <span className="pb-avatar-safe" style={{ left: percent((banner.width - safe.width) / 2, banner.width), top: percent((banner.height - safe.height) / 2, banner.height), width: percent(safe.width, banner.width), height: percent(safe.height, banner.height) }} />
    {overlap && <span className="pb-avatar-overlap" style={{ left: percent(overlap.x, banner.width), top: percent(overlap.y, banner.height), width: percent(overlap.width, banner.width), aspectRatio: "1" }} />}
  </>;
}

// The banner as the renderer draws it when none is picked: logo and brand in the safe area.
function BannerPreview({ banner, src, image, brand, accent, background }) {
  const safe = banner.safe || banner;
  const mark = safe.height * 0.5;
  const left = (banner.width - safe.width) / 2 + safe.width * 0.2;
  // A long name shrinks to stay in the safe area, as the renderer does.
  const title = Math.min(safe.height * 0.26, (safe.width * PREVIEW_ROW - mark * 1.3) / Math.max(1, textWidth(brand || "", 1)));
  return <div className={`pb-avatar-banner ${image ? "has-image" : ""}`} style={{ aspectRatio: `${banner.width} / ${banner.height}`, backgroundColor: background, "--pb-accent": accent, "--pb-ink": BANNER_INK }} data-testid="pb-avatar-banner">
    {image ? <ProjectImage src={image} alt="" className="pb-avatar-banner-image" /> : <>
      <span className="pb-avatar-banner-mark" style={{ left: percent(left, banner.width), height: percent(mark, banner.height), width: percent(mark, banner.width) }}><ProjectImage src={src} alt="" /></span>
      <span className="pb-avatar-banner-name" style={{ left: percent(left + mark * 1.3, banner.width), fontSize: `${(title / banner.width) * 100}cqw` }}>{brand}</span>
    </>}
    <BannerGuides banner={banner} />
  </div>;
}

export function AvatarPicker({ api, projectId, playbookId, network, values, translate = false, field, initial, isNoyauLogo = false, error, onChange }) {
  const [isBrowsing, setIsBrowsing] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [made, setMade] = useState([]);
  // { kind, seed, images, busy, error, ... }: the generated variants on show.
  const [generated, setGenerated] = useState(null);
  const [instruction, setInstruction] = useState("");
  // The request on show: a slower, older one (or a closed panel) must not come back over it.
  const requestRef = useRef(0);
  const mounted = useMounted();
  useEffect(() => () => { requestRef.current += 1; }, []);
  const fileRef = useRef(null);
  const value = values.avatar || DEFAULT_SOURCE;
  const base = `/api/projects/${encodeURIComponent(projectId)}/playbooks/form/${encodeURIComponent(playbookId)}`;
  const srcOf = useCallback((source) => `${base}/source?path=${encodeURIComponent(source)}`, [base]);
  const load = useCallback((offset, search) => api(`${base}/sources?${new URLSearchParams({ offset: String(offset), limit: "30", ...(search ? { search } : {}) })}`), [api, base]);
  const plan = accountPlan(network, values);
  const { accent, background, banner } = plan.assets;
  const src = srcOf(value);
  const [framed, measure] = useFramed(src);
  const finished = isFinishedAsset(value);
  const id = `pb-account-${field.id}`;
  const name = value === DEFAULT_SOURCE && isNoyauLogo ? tr("playbooks.avatarNoyauLogo") : fileName(value);
  const bannerValue = banner ? values.banner || "" : "";

  useEffect(() => {
    let live = true;
    setMade([]); setGenerated(null);
    api(`${base}/assets`).then((reply) => { if (live) setMade(reply.assets || []); }).catch(() => {});
    return () => { live = false; };
  }, [api, base]);

  const answers = () => ({ brand: values.brand, bio: values.bio, avatar: value, language: values.language });

  async function generate(kind, seed = 1) {
    const request = ++requestRef.current;
    setGenerated({ kind, seed, images: generated?.kind === kind ? generated.images : [], busy: true, error: "" });
    try {
      const reply = await api(`${base}/generate`, { method: "POST", body: JSON.stringify({ kind, seed, instruction, translate, values: answers() }) });
      if (request === requestRef.current) setGenerated({ kind, seed: reply.seed, images: reply.images || [], busy: false, error: "", tagline: reply.tagline, picture: reply.picture, pictureAvailable: reply.pictureAvailable, textKept: reply.textKept });
    } catch (failure) { if (request === requestRef.current) setGenerated({ kind, seed, images: [], busy: false, error: aiError(failure) }); }
  }

  // The picture is a shared AI job that takes minutes: asked once, then read until it is there.
  async function makePicture() {
    const request = ++requestRef.current;
    const { kind, seed, picture, tagline } = generated;
    const before = generated;
    const body = JSON.stringify({ kind, seed: seed + 1, picture, tagline, values: answers() });
    setGenerated({ ...before, busy: true, isPainting: true, error: "" });
    try {
      const { job } = await api(`${base}/picture`, { method: "POST", body });
      let reply = { pending: true };
      while (reply.pending) {
        await new Promise((resolve) => { setTimeout(resolve, PICTURE_POLL_MS); });
        if (request !== requestRef.current) return;
        reply = await api(`${base}/picture/${encodeURIComponent(job)}`, { method: "POST", body });
      }
      if (request === requestRef.current) setGenerated({ ...before, seed: reply.seed, images: reply.images, busy: false, isPainting: false, picture: "" });
    } catch (failure) { if (request === requestRef.current) setGenerated({ ...before, busy: false, isPainting: false, pictureError: aiError(failure) }); }
  }

  const close = () => { requestRef.current += 1; setGenerated(null); };

  async function upload(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) { setUploadError(tr("playbooks.avatarTooLarge")); return; }
    setIsUploading(true); setUploadError("");
    try {
      const reply = await api(`${base}/source`, { method: "POST", body: JSON.stringify({ name: file.name, mime: file.type, data: toBase64(await file.arrayBuffer()) }) });
      if (!mounted.current) return;
      onChange(field.id, reply.path);
      setIsBrowsing(false);
    } catch (failure) { setUploadError(failure.message); } finally { setIsUploading(false); }
  }

  const avatars = made.filter((item) => item.kind === "avatar");
  const banners = banner ? made.filter((item) => item.kind === "banner") : [];
  const help = uploadError || error || "";
  const label = (item) => tr("playbooks.madeFor", NETWORKS[item.network]?.label || item.network);
  return <div className="pb-account-field wide pb-avatar" role="group" aria-labelledby={`${id}-label`} aria-describedby={`${id}-help`} data-testid="pb-avatar-picker">
    <span id={`${id}-label`}>{banner ? tr("playbooks.field.avatar.label") : tr("playbooks.avatarOnly")}<small>{tr("playbooks.optional")}</small></span>
    <div className="pb-avatar-preview">
      <div className="pb-avatar-crops">
        <Crop src={src} finished={finished} framed={framed} onLoad={measure} background={background} label={tr("playbooks.avatarSquare")} />
        <Crop src={src} round finished={finished} framed={framed} background={background} label={tr("playbooks.avatarRound")} />
      </div>
      {banner && <figure className="pb-avatar-banner-figure"><BannerPreview banner={banner} src={src} image={bannerValue ? srcOf(bannerValue) : ""} brand={plan.brand} accent={accent} background={background} /><figcaption>{tr("playbooks.avatarBanner", plan.label)}{bannerValue ? ` · ${fileName(bannerValue)}` : ""}</figcaption></figure>}
    </div>
    <label className="pb-ai-field">
      <span>{tr("playbooks.imageInstruction")}<small>{tr("playbooks.optional")}</small></span>
      <input type="text" value={instruction} maxLength={200} onChange={(event) => setInstruction(event.target.value)} placeholder={tr("playbooks.imageInstructionExample")} data-testid="pb-image-instruction"
        onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />
      <small className="pb-muted">{tr(banner ? "playbooks.imageInstructionHelp" : "playbooks.avatarInstructionHelp")}</small>
    </label>
    <div className="pb-avatar-bar">
      <span className="pb-avatar-name" title={value} data-testid="pb-avatar-name">{name}</span>
      <div className="pb-avatar-actions">
        <button type="button" className="ghost" onClick={() => setIsBrowsing(!isBrowsing)} aria-expanded={isBrowsing} data-testid="pb-avatar-change"><AppIcon name={isBrowsing ? "close" : "image"} size={14} />{isBrowsing ? tr("common.close") : tr("projects.change")}</button>
        <button type="button" className="ghost" onClick={() => fileRef.current?.click()} disabled={isUploading} data-testid="pb-avatar-upload"><AppIcon name="paperclip" size={14} />{isUploading ? tr("common.loading") : tr("playbooks.avatarUpload")}</button>
        <button type="button" className="ghost" onClick={() => generate("avatar")} disabled={generated?.busy} data-testid="pb-generate-avatar"><AppIcon name="sparkle" size={14} />{tr("playbooks.generateAvatar")}</button>
        {banner && <button type="button" className="ghost" onClick={() => generate("banner")} disabled={generated?.busy} data-testid="pb-generate-banner"><AppIcon name="sparkle" size={14} />{tr("playbooks.generateBanner")}</button>}
        {bannerValue && <button type="button" className="ghost" onClick={() => onChange("banner", "")} data-testid="pb-banner-reset"><AppIcon name="refresh" size={14} />{tr("playbooks.bannerFromLogo")}</button>}
        {initial && value !== initial && <button type="button" className="ghost" onClick={() => onChange(field.id, initial)} data-testid="pb-avatar-reset"><AppIcon name="refresh" size={14} />{tr(isNoyauLogo ? "playbooks.avatarNoyauLogo" : "playbooks.avatarProjectLogo")}</button>}
        <input ref={fileRef} type="file" accept={UPLOAD_TYPES} hidden onChange={upload} data-testid="pb-avatar-file" />
      </div>
    </div>
    {isBrowsing && <ImageCandidateGrid load={load} srcOf={(image) => srcOf(image.path)} selected={value} onSelect={(path) => onChange(field.id, path)} />}
    {generated && <section className="pb-avatar-generated" aria-label={tr(generated.kind === "avatar" ? "playbooks.generatedAvatars" : "playbooks.generatedBanners")} aria-busy={generated.busy} data-testid="pb-avatar-generated">
      <header>
        <strong>{tr(generated.kind === "avatar" ? "playbooks.generatedAvatars" : "playbooks.generatedBanners")}</strong>
        <div className="pb-avatar-actions">
          <button type="button" className="ghost" onClick={() => generate(generated.kind, (generated.seed || 1) + 1)} disabled={generated.busy} data-testid="pb-generate-again"><AppIcon name="refresh" size={14} />{generated.busy ? tr("playbooks.generating") : tr("playbooks.regenerate")}</button>
          <button type="button" className="ghost pb-avatar-close" onClick={close} aria-label={tr("common.close")} title={tr("common.close")}><AppIcon name="close" size={14} /></button>
        </div>
      </header>
      {generated.textKept && <p className="pb-muted" role="status">{tr(generated.textKept === 429 ? "playbooks.taglineKeptNoQuota" : "playbooks.taglineKept")}</p>}
      {generated.pictureError && <p className="pb-field-error" role="alert">{generated.pictureError}</p>}
      {generated.picture && !generated.busy && (generated.pictureAvailable
        ? <div className="pb-ai-offer"><p className="pb-muted">{tr("playbooks.pictureOffer", generated.picture)}</p><button type="button" className="ghost" onClick={makePicture} data-testid="pb-make-picture"><AppIcon name="sparkle" size={14} />{tr("playbooks.makePicture")}</button></div>
        : <p className="pb-muted" role="status" data-testid="pb-no-picture">{tr("playbooks.noImageAi")}</p>)}
      {generated.isPainting && <p className="pb-muted" role="status">{tr("playbooks.makingPicture")}</p>}
      {generated.error ? <p className="pb-field-error" role="alert">{generated.error}</p>
        : <div className={`pb-avatar-choices is-${generated.kind}`}>
          {(generated.busy && !generated.images.length ? [0, 1, 2].map((index) => ({ variant: index })) : generated.images).map((image) => {
            const target = generated.kind === "avatar" ? field.id : "banner";
            const chosen = image.path && (generated.kind === "avatar" ? value : bannerValue) === image.path;
            return <button key={image.path || image.variant} type="button" className={`pb-avatar-choice ${image.path ? "" : "pb-skeleton"}`} aria-pressed={Boolean(chosen)} disabled={!image.path || generated.busy}
              style={{ aspectRatio: generated.kind === "avatar" ? "1" : `${(banner || {}).width || 3} / ${(banner || {}).height || 1}` }} onClick={() => onChange(target, image.path)} data-testid="pb-avatar-variant">
              {image.path && <ProjectImage src={srcOf(image.path)} alt={tr("playbooks.variantN", image.variant + 1)} />}
              {image.path && <span>{tr("playbooks.variantN", image.variant + 1)}</span>}
            </button>;
          })}
        </div>}
    </section>}
    {(avatars.length > 0 || banners.length > 0) && <section className="pb-avatar-made" aria-label={tr("playbooks.madeAssets")} data-testid="pb-avatar-made">
      <strong>{tr("playbooks.madeAssets")}</strong>
      <div className="pb-avatar-choices is-made">
        {avatars.map((item) => <button key={item.path} type="button" className="pb-avatar-choice is-avatar" aria-pressed={value === item.path} title={item.path} onClick={() => onChange(field.id, item.path)} data-testid="pb-avatar-made-item">
          <ProjectImage src={srcOf(item.path)} alt={label(item)} /><span>{label(item)}</span>
        </button>)}
        {banners.map((item) => <button key={item.path} type="button" className="pb-avatar-choice is-banner" aria-pressed={bannerValue === item.path} title={item.path} onClick={() => onChange("banner", item.path)} data-testid="pb-avatar-made-item">
          <ProjectImage src={srcOf(item.path)} alt={label(item)} /><span>{label(item)}</span>
        </button>)}
      </div>
    </section>}
    <small id={`${id}-help`} className={help ? "pb-field-error" : "pb-muted"} role={help ? "alert" : undefined}>{help || (banner ? tr("playbooks.avatarHelp") : `${tr("playbooks.noBannerOnNetwork", plan.label)} ${tr("playbooks.avatarHelp")}`)}</small>
  </div>;
}
