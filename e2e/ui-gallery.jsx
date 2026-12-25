// SPDX-License-Identifier: AGPL-3.0-only
// Every shared primitive (apps/web/src/ui/) in every size and state: ?theme=light, ?density=compact|spacious.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/appearance.css";
import "../apps/web/src/design/shell.css";
import "../apps/web/src/design/overlays.css";
import "../apps/web/src/design/touch.css";
import { AppIcon } from "../apps/web/src/app-icon.jsx";
import { Button } from "../apps/web/src/ui/button.jsx";
import { IconButton } from "../apps/web/src/ui/icon-button.jsx";
import { Field, TextInput, TextArea } from "../apps/web/src/ui/field.jsx";
import { SearchField } from "../apps/web/src/ui/search-field.jsx";
import { Select } from "../apps/web/src/ui/select.jsx";
import { Switch } from "../apps/web/src/ui/switch.jsx";
import { Checkbox } from "../apps/web/src/ui/checkbox.jsx";
import { RollingNumber } from "../apps/web/src/ui/rolling-number.jsx";
import { Segmented } from "../apps/web/src/ui/segmented.jsx";
import { Tabs } from "../apps/web/src/ui/tabs.jsx";
import { Chip } from "../apps/web/src/ui/chip.jsx";
import { Card } from "../apps/web/src/ui/card.jsx";
import { Banner } from "../apps/web/src/ui/banner.jsx";
import { EmptyState } from "../apps/web/src/ui/empty-state.jsx";
import { PageHeader } from "../apps/web/src/ui/page-header.jsx";
import { SettingsRow } from "../apps/web/src/ui/settings-row.jsx";
import { Skeleton } from "../apps/web/src/ui/skeleton.jsx";
import "./ui-gallery.css";

const query = new URLSearchParams(location.search);
document.documentElement.dataset.theme = query.get("theme") || "noyau";
if (query.get("density")) document.documentElement.dataset.density = query.get("density");

const SIZES = ["sm", "md", "lg"];
const VARIANTS = ["primary", "secondary", "ghost", "danger"];
const LONG = "A deliberately long label that has to ellipsize instead of pushing the layout";

function Section({ id, title, children }) {
  return <section className="gallery-section" id={id}><h2>{title}</h2>{children}</section>;
}

function Gallery() {
  const [isOn, setIsOn] = useState(true);
  const [isOff, setIsOff] = useState(false);
  const [density, setDensity] = useState("comfortable");
  const [tab, setTab] = useState("keys");
  const [model, setModel] = useState("sonnet");
  const [filter, setFilter] = useState(true);
  const [search, setSearch] = useState("");
  const [filledSearch, setFilledSearch] = useState("Atlas");
  const [chips, setChips] = useState(["2 hours", "Tonight 19:00", "Monday 9:00"]);
  return (
    <main className="gallery" data-testid="gallery">
      <PageHeader title="UI gallery" description="Every shared component in every size and state. Source of truth for docs/ui-norms.md."
        actions={<><Button icon={<AppIcon name="refresh" size={16} />}>Refresh</Button><Button variant="primary" icon={<AppIcon name="plus" size={16} />}>New item</Button></>} />

      <Section id="buttons" title="Buttons">
        {SIZES.map((size) => (
          <div className="gallery-line" key={size} data-size={size}>
            {VARIANTS.map((variant) => <Button key={variant} variant={variant} size={size}>{variant[0].toUpperCase() + variant.slice(1)}</Button>)}
            <Button size={size} disabled>Disabled</Button>
            <Button size={size} busy>Saving</Button>
            <IconButton size={size} label="Copy"><AppIcon name="copy" size={16} /></IconButton>
            <IconButton size={size} variant="secondary" label="Settings"><AppIcon name="settings" size={16} /></IconButton>
          </div>
        ))}
        <div className="gallery-line gallery-narrow"><Button variant="secondary">{LONG}</Button></div>
        <div className="gallery-line"><Button href="#buttons" variant="secondary">Link styled as a button</Button><Button variant="primary" block>Full-width action</Button></div>
      </Section>

      <Section id="fields" title="Fields">
        <div className="gallery-grid">
          <Field label="Name" hint="Shown to the other members."><TextInput placeholder="Atlas" /></Field>
          <Field label="Server address" error="Enter an address that starts with https://"><TextInput defaultValue="atlas.local" /></Field>
          <Field label="Disabled"><TextInput defaultValue="Read only" disabled /></Field>
          <Field label="Model"><Select label="Model" value={model} onChange={setModel} options={[{ value: "sonnet", label: "Sonnet" }, { value: "opus", label: "Opus" }, { value: "haiku", label: "Haiku" }, { value: "local", label: "Local model" }, { value: "auto", label: "Automatic" }]} /></Field>
          <Field label="Notes" hint="Markdown is fine."><TextArea placeholder="What should the agent know?" /></Field>
        </div>
        <div className="gallery-line">
          {SIZES.map((size) => <TextInput key={size} size={size} aria-label={`Search ${size}`} placeholder={`Search (${size})`} />)}
        </div>
        <div className="gallery-line">
          <SearchField label="Search machines" value={search} onChange={setSearch} />
          <SearchField label="Search projects" value={filledSearch} onChange={setFilledSearch} />
        </div>
      </Section>

      <Section id="choices" title="Switches, segments, tabs, chips">
        <div className="gallery-line">
          <Switch checked={isOn} onChange={setIsOn} label="Enabled switch" />
          <Switch checked={isOff} onChange={setIsOff} label="Disabled switch" />
          <Switch checked disabled label="Locked on" />
          <Checkbox checked={isOn} onChange={() => setIsOn(!isOn)} label="Selected row" />
          <Checkbox checked={isOff} onChange={() => setIsOff(!isOff)} label="Row" />
          <Checkbox checked={false} mixed onChange={() => {}} label="Some rows" />
          <RollingNumber value={128} />
        </div>
        {SIZES.map((size) => (
          <div className="gallery-line" key={size}>
            <Segmented size={size} label={`Density ${size}`} value={density} onChange={setDensity} options={[{ value: "compact", label: "Compact" }, { value: "comfortable", label: "Comfortable" }, { value: "spacious", label: "Spacious" }]} />
          </div>
        ))}
        <Tabs label="Gateway" value={tab} onChange={setTab} items={[{ value: "keys", label: "My keys", count: 2 }, { value: "usage", label: "Usage" }, { value: "connect", label: "Connect a tool" }]} />
        <div className="gallery-line">
          <Chip>Default</Chip>
          <Chip tone="success">Online</Chip>
          <Chip tone="warning">Waiting</Chip>
          <Chip tone="error">Failed</Chip>
          <Chip selected={filter} onClick={() => setFilter(!filter)}>All projects</Chip>
          {chips.map((chip) => <Chip key={chip} onRemove={() => setChips(chips.filter((item) => item !== chip))} removeLabel={`Remove ${chip}`}>{chip}</Chip>)}
        </div>
      </Section>

      <Section id="settings" title="Settings card">
        <Card title="Machines" description="Your machines lend their software to agents." actions={<Button variant="primary" size="sm">Link machine</Button>}>
          <SettingsRow label="Follow the device theme" hint="The chosen theme stays whatever the device setting is."><Switch checked={isOn} onChange={setIsOn} label="Follow the device theme" /></SettingsRow>
          <SettingsRow label="Density" hint="Spacing of lists, cards and menus."><Segmented label="Density" value={density} onChange={setDensity} options={[{ value: "compact", label: "Compact" }, { value: "comfortable", label: "Comfortable" }, { value: "spacious", label: "Spacious" }]} /></SettingsRow>
          <SettingsRow label="Default model" hint="Used when an agent starts without one."><Select label="Default model" value={model} onChange={setModel} options={[{ value: "sonnet", label: "Sonnet" }, { value: "opus", label: "Opus" }, { value: "haiku", label: "Haiku" }]} /></SettingsRow>
          <SettingsRow label={LONG} hint="A long label wraps on two lines and the control stays on the right edge."><Button size="sm">Copy key</Button><Switch checked={isOff} onChange={setIsOff} label="Long label switch" /></SettingsRow>
        </Card>
        <Card tone="danger" title="Danger zone">
          <SettingsRow label="Delete this machine" hint="Agents lose access to its software right away."><Button variant="danger">Delete machine</Button></SettingsRow>
        </Card>
      </Section>

      <Section id="states" title="Banners, empty, loading">
        <Banner tone="info" title="The gateway is off">Your keys stay valid until an administrator turns it back on.</Banner>
        <Banner tone="success">Machine linked.</Banner>
        <Banner tone="warning" title="Quota almost used" action={<Button size="sm">See usage</Button>}>Claude has 8 % left until 14:00.</Banner>
        <Banner tone="error" title="Could not reach Atlas">Check that the machine is on, then try again.</Banner>
        <Card><EmptyState icon={<AppIcon name="folder" size={28} />} title="No machine linked yet" description="Link a computer to let agents use its software." action={<Button variant="primary">Link machine</Button>} /></Card>
        <Card><Skeleton kind="rows" count={2} label="Loading machines" /></Card>
      </Section>
    </main>
  );
}

createRoot(document.getElementById("root")).render(<Gallery />);
