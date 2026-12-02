// SPDX-License-Identifier: AGPL-3.0-only
// Défilement de la vue terminal (molette au bureau, doigt au téléphone), par connexion.
// Claude Code tourne en écran alternatif avec suivi souris : tmux n'a alors aucun historique
// (history_size 0) et le copy-mode ne montrait rien. La molette est transmise à l'agent comme
// le ferait un vrai terminal ; le copy-mode tmux reste pour les sorties texte classiques.

export const PANE_SCROLL_FORMAT = "#{alternate_on} #{mouse_any_flag} #{mouse_sgr_flag} #{pane_width} #{pane_height} #{pane_in_mode}";

export function parsePaneScroll(output) {
  const [alternate, mouse, sgr, width, height, inMode] = String(output || "").trim().split(/\s+/).map(Number);
  return { alternate: alternate === 1, mouse: mouse === 1, sgr: sgr === 1, width: width || 80, height: height || 24, inMode: inMode === 1 };
}

export function scrollMode(pane) {
  if (pane.inMode) return "copy";
  if (pane.alternate && pane.mouse) return "mouse";
  if (pane.alternate) return "keys";
  return "history";
}

// Un cran de molette fait défiler environ 3 lignes dans les TUI : le doigt, qui avance ligne à ligne, cumule.
export const LINES_PER_WHEEL = 3;

export function wheelHex(direction, pane, times = 1) {
  const button = direction === "up" ? 64 : 65;
  const col = Math.max(1, Math.round(pane.width / 2));
  const row = Math.max(1, Math.round(pane.height / 2));
  const one = pane.sgr
    ? `\x1b[<${button};${col};${row}M`
    : `\x1b[M${String.fromCharCode(32 + button, 32 + Math.min(col, 223), 32 + Math.min(row, 223))}`;
  return [...one.repeat(times)].map((character) => character.charCodeAt(0).toString(16).padStart(2, "0"));
}

export class TerminalScroller {
  constructor({ run, target, onState = () => {} }) {
    this.run = run;
    this.target = target;
    this.onState = onState;
    this.copyMode = false; // copy-mode ouvert par cette connexion
    this.wheelNet = 0; // crans vers le haut envoyés à l'agent, pas encore compensés
    this.keyRemainder = 0;
    this.wheelRemainder = 0;
    this.away = false;
    this.cached = null;
  }

  // Le doigt envoie un message toutes les 16 ms : l'état du pane est relu au plus toutes les 400 ms.
  async pane(fresh = false) {
    if (!fresh && this.cached && Date.now() - this.cached.at < 400) return this.cached.pane;
    const result = await this.run(["display-message", "-p", "-t", this.target, PANE_SCROLL_FORMAT]);
    this.cached = { at: Date.now(), pane: parsePaneScroll(result?.stdout) };
    return this.cached.pane;
  }

  emit() {
    const away = this.copyMode || this.wheelNet > 0;
    if (away === this.away) return;
    this.away = away;
    this.onState({ away });
  }

  async scroll(direction, count) {
    const pane = await this.pane();
    const mode = scrollMode(pane);
    if (mode === "mouse") {
      this.wheelRemainder += direction === "up" ? count : -count;
      const steps = Math.trunc(this.wheelRemainder / LINES_PER_WHEEL);
      const times = Math.min(10, Math.abs(steps));
      this.wheelRemainder -= steps * LINES_PER_WHEEL;
      if (times) {
        await this.run(["send-keys", "-t", this.target, "-H", ...wheelHex(steps > 0 ? "up" : "down", pane, times)]);
        this.wheelNet = Math.max(0, this.wheelNet + (steps > 0 ? times : -times));
      }
    } else if (mode === "keys") {
      // Écran plein sans souris : Page préc./suiv. par demi-écran (les flèches parcourraient l'historique des invites).
      this.keyRemainder += direction === "up" ? count : -count;
      const page = Math.max(4, Math.floor(pane.height / 2));
      while (Math.abs(this.keyRemainder) >= page) {
        const up = this.keyRemainder > 0;
        await this.run(["send-keys", "-t", this.target, up ? "PPage" : "NPage"]);
        this.keyRemainder += up ? -page : page;
      }
    } else if (mode === "copy") {
      this.copyMode = true;
      if (direction === "up") await this.run(["send-keys", "-X", "-N", String(count), "-t", this.target, "scroll-up"]);
      else {
        const result = await this.run(["send-keys", "-X", "-N", String(count), "-t", this.target, "scroll-down", ";", "display-message", "-p", "-t", this.target, "#{scroll_position}"]);
        if (Number(String(result?.stdout ?? "1").trim()) === 0) await this.leaveCopyMode();
      }
    } else if (direction === "up") {
      this.cached = null;
      await this.run(["copy-mode", "-t", this.target, ";", "send-keys", "-X", "-N", String(count), "-t", this.target, "scroll-up"]);
      this.copyMode = true;
    }
    this.emit();
  }

  async leaveCopyMode() {
    if (!this.copyMode) return;
    this.copyMode = false;
    this.cached = null;
    await this.run(["send-keys", "-X", "-t", this.target, "cancel"]).catch(() => {});
  }

  // « Revenir en bas » : quitte l'historique tmux, ou renvoie à l'agent autant de crans vers le bas.
  async bottom() {
    this.keyRemainder = 0;
    this.wheelRemainder = 0;
    await this.leaveCopyMode();
    if (this.wheelNet > 0) {
      const pane = await this.pane(true);
      if (scrollMode(pane) === "mouse") await this.run(["send-keys", "-t", this.target, "-H", ...wheelHex("down", pane, Math.min(this.wheelNet, 200))]);
      this.wheelNet = 0;
    }
    this.emit();
  }

  // Saisie : l'agent revient de lui-même en bas, tmux quitte le copy-mode.
  async typed() {
    await this.leaveCopyMode();
    this.wheelNet = 0;
    this.keyRemainder = 0;
    this.wheelRemainder = 0;
    this.emit();
  }
}
