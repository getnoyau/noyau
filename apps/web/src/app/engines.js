// SPDX-License-Identifier: AGPL-3.0-only
import { GENERIC_ASSISTANT_META } from "../engine-providers.jsx";
import { tr } from "../i18n.js";

export const assistantMeta = {
  codex: { label: tr("common.codex"), glyph: "C", color: "green" },
  claude: { label: tr("common.claude"), glyph: "A", color: "orange" },
  "claude-design": { label: tr("common.claudeDesign"), glyph: "D", color: "orange" },
  antigravity: { label: tr("common.antigravity"), glyph: "G", color: "violet" },
  shell: { label: tr("common.terminal"), glyph: ">_", color: "blue" },
  ...GENERIC_ASSISTANT_META,
};
// Offered = installed and not turned off by an admin (assistants.adminDisabled comes from /api/sessions).
export const engineOffered = (assistants, id) => assistants?.[id] !== false && !assistants?.adminDisabled?.includes(id);
