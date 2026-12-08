// SPDX-License-Identifier: AGPL-3.0-only
// Regenerates the binary fixtures (fake data only): node apps/server/vault-transfer/fixtures/generate.mjs
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync, strToU8 } from "fflate";
import kdbxweb from "kdbxweb";
import { encryptedBitwardenJson } from "../bitwarden.js";
import "../keepass.js";

const here = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURE_PASSWORD = "fixture-password-123";

const fake = { name: "Encrypted Example", folder: "", username: "grace", email: "", password: "Fake-BW-Encrypted-1", url: "https://enc.example.test", otherUrls: [], totp: "", recoveryCodes: "", notes: "", fields: [], files: [] };
await fs.writeFile(path.join(here, "bitwarden-encrypted.json"), JSON.stringify(await encryptedBitwardenJson([fake], FIXTURE_PASSWORD, { iterations: 5000 }), null, 2));

// KeePassXC's default KDBX 4 layout: Argon2d, a group tree, an otp field and an attachment.
const db = kdbxweb.Kdbx.create(new kdbxweb.Credentials(kdbxweb.ProtectedValue.fromString(FIXTURE_PASSWORD)), "Fake");
db.setKdf(kdbxweb.Consts.KdfId.Argon2d);
db.header.kdfParameters.set("M", kdbxweb.VarDictionary.ValueType.UInt64, kdbxweb.Int64.from(1024 * 1024));
const group = db.createGroup(db.getDefaultGroup(), "Servers");
const entry = db.createEntry(group);
entry.fields.set("Title", "NAS Example");
entry.fields.set("UserName", "heidi");
entry.fields.set("Password", kdbxweb.ProtectedValue.fromString("Fake-KDBX-1"));
entry.fields.set("URL", "https://nas.example.test");
entry.fields.set("Notes", "fake nas note");
entry.fields.set("otp", kdbxweb.ProtectedValue.fromString("otpauth://totp/NAS:heidi?secret=JBSWY3DPEHPK3PXP"));
entry.fields.set("recovery", kdbxweb.ProtectedValue.fromString("fake-rc-1 fake-rc-2"));
entry.binaries.set("id_fake.pub", await db.createBinary(kdbxweb.ProtectedValue.fromBinary(new TextEncoder().encode("ssh-ed25519 AAAAFAKE fake@example.test").buffer)));
await fs.writeFile(path.join(here, "keepass.kdbx"), Buffer.from(await db.save()));

const exportData = {
  accounts: [{
    attrs: { accountName: "Fake", name: "Fake", email: "ivan@example.test" },
    vaults: [{
      attrs: { uuid: "v1", name: "Private" },
      items: [
        {
          uuid: "i1", favIndex: 0, createdAt: 1700000000, updatedAt: 1700000000, state: "active", categoryUuid: "001",
          details: {
            loginFields: [
              { value: "ivan", id: "", name: "username", fieldType: "T", designation: "username" },
              { value: "Fake-1PUX-1", id: "", name: "password", fieldType: "P", designation: "password" },
            ],
            notesPlain: "fake 1password note",
            sections: [{ title: "Security", name: "s1", fields: [
              { title: "one-time password", id: "TOTP_1", value: { totp: "otpauth://totp/Ex:ivan?secret=JBSWY3DPEHPK3PXP" } },
              { title: "Backup codes", id: "bc", value: { concealed: "fake-backup-1 fake-backup-2" } },
              { title: "pin", id: "pin", value: { concealed: "9999" } },
            ] }],
            passwordHistory: [],
          },
          overview: { subtitle: "ivan", urls: [{ label: "", url: "https://one.example.test" }], title: "One Example", url: "https://one.example.test", tags: [] },
        },
        { uuid: "i2", state: "archived", categoryUuid: "001", details: {}, overview: { title: "Archived" } },
      ],
    }],
  }],
};
await fs.writeFile(path.join(here, "onepassword.1pux"), zipSync({ "export.attributes": strToU8("{\"version\":3}"), "export.data": strToU8(JSON.stringify(exportData)), "files/": new Uint8Array() }));
console.log("fixtures written");
