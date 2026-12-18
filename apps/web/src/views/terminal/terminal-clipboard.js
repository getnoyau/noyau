// SPDX-License-Identifier: AGPL-3.0-only
import { Clipboard } from "@capacitor/clipboard";
import { writeClipboard } from "../../copy-text.js";
import { noyauAlert, noyauPrompt } from "../../dialog-host.jsx";
import { tr } from "../../i18n.js";
import { readNativeClipboard } from "../../native-clipboard.js";
import { isNative } from "../../native-mobile.js";

async function readBrowserClipboardImage() {
  const items = await navigator.clipboard.read();
  for (const item of items) {
    const imageType = item.types.find((type) => type.startsWith("image/"));
    if (!imageType) continue;
    const blob = await item.getType(imageType);
    const ext = imageType.split("/")[1]?.replace("jpeg", "jpg") || "png";
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    return new File([blob], `capture-${stamp}.${ext}`, { type: imageType });
  }
  return null;
}

export function createTerminalClipboard({ terminalRef, clipboardBusyRef, sendFile, sendKeyboardData }) {
  async function pasteNativeClipboard(imageOnly = false) {
    if (clipboardBusyRef.current) return;
    clipboardBusyRef.current = true;
    try {
      const result = await readNativeClipboard(Clipboard, { imageOnly });
      if (result.kind === "image") await sendFile(new File([result.blob], `capture-${Date.now()}.${result.ext}`, { type: result.type }), { submit: false });
      else sendKeyboardData(result.value);
    } catch (error) {
      noyauAlert(error.message || tr("terminal.clipboardAccessDeniedPhone"));
    } finally {
      clipboardBusyRef.current = false;
    }
  }

  async function pasteImageOnly() {
    if (isNative) return pasteNativeClipboard(true);
    try {
      if (!window.isSecureContext || !navigator.clipboard?.read) {
        noyauAlert(tr("terminal.clipboardUnavailableUseCtrlV"));
        return;
      }
      const file = await readBrowserClipboardImage();
      if (file) { await sendFile(file, { submit: false }); return; }
      noyauAlert(tr("terminal.noImageFoundClipboardTake"));
    } catch {
      noyauAlert(tr("terminal.cantAccessClipboardCheckPermissions"));
    }
  }

  async function pasteClipboard() {
    if (isNative) return pasteNativeClipboard();
    try {
      if (!window.isSecureContext) throw new Error("insecure");
      if (navigator.clipboard?.read) {
        try {
          const file = await readBrowserClipboardImage();
          if (file) { await sendFile(file, { submit: false }); return; }
        } catch {}
      }
      if (!navigator.clipboard?.readText) throw new Error("insecure");
      const data = await navigator.clipboard.readText();
      if (!data) throw new Error(tr("native.clipboardEmpty"));
      sendKeyboardData(data);
    } catch (error) {
      if (error.message === tr("native.clipboardEmpty")) return noyauAlert(error.message);
      // Without a secure context, reading the clipboard is blocked: ask for manual paste.
      const manual = await noyauPrompt(tr("terminal.pasteTextSendAgentHere"), { multiline: true, confirmLabel: tr("common.send") });
      if (manual) sendKeyboardData(manual);
    }
  }

  async function copyText(value) {
    if (!await writeClipboard(value)) noyauAlert(tr("terminal.copyDeniedBrowser"));
  }

  async function copyTerminal() {
    try {
      const terminal = terminalRef.current;
      if (!terminal) throw new Error(tr("terminal.terminalUnavailable"));
      let content = terminal.getSelection();
      if (!content) {
        const buffer = terminal.buffer.active;
        const start = Math.max(0, buffer.viewportY);
        const lines = [];
        for (let row = start; row < Math.min(buffer.length, start + terminal.rows); row += 1) {
          lines.push(buffer.getLine(row)?.translateToString(true) || "");
        }
        content = lines.join("\n").trimEnd();
      }
      if (!content) throw new Error(tr("terminal.terminalEmpty"));
      if (!await writeClipboard(content)) throw new Error(tr("terminal.copyDeniedBrowser"));
    } catch (error) {
      noyauAlert(error.message || tr("terminal.clipboardCopyDenied"));
    }
  }

  return { pasteImageOnly, pasteClipboard, copyText, copyTerminal };
}
