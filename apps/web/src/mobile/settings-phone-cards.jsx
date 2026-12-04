// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { tr } from "../i18n.js";
import { AvatarFace } from "../user-avatar.jsx";
import { NyMark } from "./space-screen.jsx";
import { SkeletonBar } from "../ui/skeleton.jsx";

const Chevron = () => <svg className="ny-m-chevron" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>;
const roleOf = (profile) => (profile?.primary ? tr("mobile.mainProfile") : profile?.role === "admin" ? tr("common.administrator") : tr("common.user"));

// Mockup 07: who is signed in, other accounts (admins), and the invitation entry. Profiles no longer switch: each signs in on its own.
export function PhoneProfileCard({ profile, profiles = [], isAdmin = false, onAccount, onAccounts }) {
  if (!profile) return null;
  const others = isAdmin ? profiles.filter((item) => item.id !== profile.id).slice(0, 2) : [];
  const row = (item, onClick, own) => <button type="button" key={item.id} className="ny-m-settings-row ny-m-profile-row" data-profile={item.id} onClick={onClick}>
    <span className="ny-m-profile-avatar" data-tone={own ? "accent" : "other"}><AvatarFace url={item.avatarUrl} name={item.name} size={64} /></span>
    <span className="ny-m-settings-text"><strong>{item.name || tr("common.myAccount")}</strong></span>
    <span className="ny-m-settings-value">{own ? roleOf(item) : ""}</span>
    <Chevron />
  </button>;
  return <section className="ny-m-settings-group ny-m-settings-card" aria-label={tr("mobile.profiles")}>
    <div className="ny-m-settings-rows">
      {row(profile, onAccount, true)}
      {others.map((item) => row(item, onAccounts, false))}
      {isAdmin && <button type="button" className="ny-m-settings-row ny-m-profile-add" onClick={onAccounts}>
        <span className="ny-m-settings-icon" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M10 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM3 20a7 7 0 0 1 11.5-5.4M19 14v6M16 17h6" /></svg></span>
        <span className="ny-m-settings-text"><strong>{tr("mobile.addProfile")}</strong></span>
      </button>}
    </div>
  </section>;
}

const CONNECT_KEY = "noyau:connect-card";
const cachedConnect = () => { try { return JSON.parse(localStorage.getItem(CONNECT_KEY) || "null"); } catch { return null; } };

// Mockup 07: Noyau Connect at a glance (admins); the card opens its own page, Administration › Noyau Connect.
// The last known state (or a placeholder of the same height) holds its place, so the groups below never jump.
export function PhoneConnectCard({ api, onOpen }) {
  const [status, setStatus] = useState(() => cachedConnect() || "loading");
  useEffect(() => {
    let live = true;
    const keep = (data) => {
      if (!live) return;
      const next = data ? { paired: Boolean(data.paired), enabled: Boolean(data.enabled) } : null;
      setStatus(next);
      try { if (next) localStorage.setItem(CONNECT_KEY, JSON.stringify(next)); else localStorage.removeItem(CONNECT_KEY); } catch {}
    };
    api?.("/api/noyau-home").then(keep, () => keep(null));
    return () => { live = false; };
  }, [api]);
  if (!status) return null;
  if (status === "loading") return <section className="ny-m-settings-group ny-m-settings-card" aria-hidden="true">
    <div className="ny-m-connect ny-m-connect-wait"><SkeletonBar w={26} h={26} /><span className="ny-m-settings-text"><SkeletonBar w="60%" h={14} /><SkeletonBar w="85%" h={12} /></span></div>
  </section>;
  const on = Boolean(status.paired && status.enabled);
  return <section className="ny-m-settings-group ny-m-settings-card" aria-label="Noyau Connect">
    <button type="button" className="ny-m-connect" data-on={on ? "true" : "false"} onClick={onOpen}>
      <NyMark className="ny-m-connect-mark" />
      <span className="ny-m-settings-text"><strong>Noyau Connect</strong><small>{on ? tr("mobile.agentsReachableAnywhere") : tr("mobile.agentsReachableAnywhereNoVpn")}</small></span>
      <span className="ny-m-connect-pill">{on ? tr("common.manage") : tr("common.enable")}</span>
    </button>
  </section>;
}

export function PhoneSettingsFooter({ sourceUrl }) {
  return <a className="ny-m-settings-footer" href={sourceUrl || "https://github.com/getnoyau/noyau"} target="_blank" rel="noopener noreferrer">{tr("common.poweredNoyau")}</a>;
}
