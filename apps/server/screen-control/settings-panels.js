// SPDX-License-Identifier: AGPL-3.0-only
// Which panels of the system settings app need the founder's one tap: those that change who can get in, what is protected or
// whether the machine can be recovered. The panel's own id decides, because it is the same in every display language; names are
// only for systems that give no id.
const SETTINGS_APPS = /control-center|org\.gnome\.settings|system[ -]?settings|system[ -]?preferences|^settings$|ms-settings/i;
// macOS names the owner of a window in the display language; its bundle id (appId) is better when the driver gives it.
const TRANSLATED_APPS = /^(?:réglages système|préférences système|systemeinstellungen|(?:ajustes|configuración|preferencias) del sistema|impostazioni di sistema|preferenze di sistema|(?:ajustes|definições|configurações) do sistema|systeeminstellingen)$/i;
// GNOME keeps users and remote access under "system", and VPNs under "network"; macOS keeps its firewall under Network.
// Windows has no page id: its driver gives the names of the page's controls (CapabilityAccess = camera, microphone...).
const SENSITIVE_IDS = /^(?:system|network)$|network-?settings|nesettings|touch-?id|apple-?id|lock-?screen|login|capabilityaccess|assignedaccess|defender|find-?my|developer|proxy|remote-?desktop|connections_|installedapps|bitlocker|account|user|passw|sign-?in|privacy|security|firewall|permission|update|recovery|reset|disk|partition|vpn|sharing/i;
// Windows Settings is titled "Settings - Accounts - Your info"; without the heading, which can fail to be read, any page may be shown.
const WINDOWS_APP = /^systemsettings$/i;
// The groups of controls seen on harmless Windows pages. Anything else asks for the card: a page nobody measured, or names that
// would turn out to be translated.
const FREE_WINDOWS_GROUPS = /^(?:accessibility|audio|datausage|datetime|desktoptaskbar|devices?|display|easeofaccess|focusassist|home|homepage|input|keyboard|multilingual|multitasking|notifications|pcsystem|personalize|powerandbattery|powerandsleep|region|storagesense|taskbar|typing|usb|xlinks)_/i;
// Of these, the ones also seen on a page that asks: such a page can show them alone while it loads, so they free no page by themselves.
const SHARED_WINDOWS_NAMES = /^(?:pcsystem|region|xlinks)_|_additional$|^personalize_(?:accountpicture|lockscreen|logonscreen|screen)|^storagesense_(?:app|totalapps|workload)|^taskbar_endtask$|^device_(?:printerlist|dsm)/i;
const isFreeWindowsPage = (names) => names.every((name) => FREE_WINDOWS_GROUPS.test(name)) && names.some((name) => !SHARED_WINDOWS_NAMES.test(name));

const NAMES = {
  en: "users?|accounts?|passwords?|security|firewall|privacy|permissions?|disks?|partitions?|storage devices|updates?|software update|reset|recovery|vpn|power off|shut ?down|reboot|restart",
  fr: "utilisateurs?|comptes?|mots? de passe|sécurité|pare-feu|confidentialité|autorisations?|disques?|partitions?|périphériques de stockage|mises? à jour|réinitialis\\p{L}*|récupération|éteindre|arrêter|redémarr\\p{L}*",
  de: "benutzer|konto|konten|passw(?:ort|örter)|kennw(?:ort|örter)|\\p{L}*sicherheit|datenschutz|berechtigung(?:en)?|datenträger|laufwerke?|partition(?:en)?|\\p{L}*updates?|aktualisierung(?:en)?|zurücksetzen|wiederherstell\\p{L}*|herunterfahren|neu ?start\\p{L}*",
  es: "usuarios?|cuentas?|contraseñas?|seguridad|cortafuegos|privacidad|permisos?|discos?|partición|particiones|actualización|actualizaciones|restablec\\p{L}*|recuperación|apagar|reiniciar",
  it: "utent[ei]|sicurezza|autorizzazion[ei]|permessi|disc(?:o|hi)|partizion[ei]|aggiornament[oi]|ripristin\\p{L}*|recupero|spegni|riavvia",
  pt: "usuários?|utilizador(?:es)?|contas?|senhas?|palavras?-passe|segurança|privacidade|permiss(?:ão|ões)|partiç(?:ão|ões)|atualizaç(?:ão|ões)|redefinir|repor|recuperação|desligar",
  nl: "gebruikers?|wachtwoord(?:en)?|beveiliging|machtigingen|schij(?:f|ven)|partities|herstel(?:len)?|afsluiten|uitschakelen",
};
// \b only knows ASCII letters: "sécurité" would never end on one.
const SENSITIVE_NAMES = new RegExp(`(?<!\\p{L})(?:${Object.values(NAMES).join("|")})(?!\\p{L})`, "iu");
const OTHER_SCRIPT = /[^\p{Script=Latin}\P{L}]/u;

export const isSettingsApp = (window) => SETTINGS_APPS.test(String(window?.app || "")) || SETTINGS_APPS.test(String(window?.appId || "")) || TRANSLATED_APPS.test(String(window?.app || "").normalize("NFC"));

// window.panel: the id, null when the panel shown could not be read (the card is asked, never skipped), undefined when this
// system has no such id: then the title is searched for a known name, and one in another alphabet cannot be judged.
export function isSensitivePanel(window) {
  if (!isSettingsApp(window)) return false;
  if (window.panel === null) return true;
  const title = String(window.title || "").normalize("NFC");
  if (window.panel !== undefined && SENSITIVE_IDS.test(window.panel)) return true;
  if (window.panel === undefined && WINDOWS_APP.test(window.app) && !title.includes(" - ")) return true;
  if (window.panel !== undefined && WINDOWS_APP.test(window.app) && !isFreeWindowsPage(window.panel.split(" "))) return true;
  return SENSITIVE_NAMES.test(title) || (window.panel === undefined && OTHER_SCRIPT.test(title));
}
