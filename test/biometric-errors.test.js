// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { BIOMETRIC_ERROR_CODES, biometricErrorCode, biometricSensor, biometricUnavailableReason, describeBiometricError, sensorKind } from "../apps/web/src/biometric-errors.js";

const native = (code, message = `raw ${code} NSOSStatusErrorDomain`) => Object.assign(new Error(message), { code });

test("each shared iOS/Android native code keeps its meaning", () => {
  for (const code of ["CANCELLED", "BUSY", "FAILED", "LOCKOUT", "LOCKOUT_PERMANENT", "INVALIDATED", "NOT_ENROLLED", "NO_PASSCODE", "UNAVAILABLE", "VAULT", "EXPIRED", "REVOKED"]) assert.equal(biometricErrorCode(native(code)), code);
  assert.equal(biometricErrorCode(native("INVALID")), "VAULT");
  assert.equal(biometricErrorCode(native("STORAGE")), "VAULT");
  assert.equal(biometricErrorCode(native("UNIMPLEMENTED")), "UNAVAILABLE");
  assert.equal(biometricErrorCode("NOT_ENABLED"), "VAULT");
});

test("server and network: HTTP status, public code, offline", () => {
  assert.equal(biometricErrorCode(new TypeError("Failed to fetch")), "OFFLINE");
  assert.equal(biometricErrorCode(Object.assign(new Error("t"), { name: "TimeoutError" })), "OFFLINE");
  assert.equal(biometricErrorCode({ status: 429 }), "RATE_LIMITED");
  assert.equal(biometricErrorCode({ status: 401 }), "REVOKED");
  assert.equal(biometricErrorCode({ status: 401 }, { context: "enroll" }), "WRONG_PASSWORD");
  assert.equal(biometricErrorCode({ status: 401, serverCode: "REVOKED" }, { context: "enroll" }), "REVOKED");
  assert.equal(biometricErrorCode({ status: 409 }), "DEVICE_LIMIT");
  assert.equal(biometricErrorCode({ status: 503 }), "SERVER");
  assert.equal(biometricErrorCode(new SyntaxError("Unexpected token")), "VAULT");
  assert.equal(biometricErrorCode(new Error("bizarre")), "UNKNOWN");
  assert.equal(biometricErrorCode(null), "UNKNOWN");
});

test("silent cancel, broken access = reconnect, never technical text", () => {
  assert.deepEqual(describeBiometricError(native("CANCELLED")).tone, "quiet");
  assert.equal(describeBiometricError(native("CANCELLED")).title, "");
  for (const code of ["INVALIDATED", "EXPIRED", "REVOKED", "APPROVAL_NEEDED"]) assert.equal(describeBiometricError(native(code)).action, "relogin", code);
  // An unreadable vault is often momentary (app switch): retrying must not revoke the phone.
  assert.equal(describeBiometricError(native("VAULT")).action, "retry");
  for (const code of ["LOCKOUT", "LOCKOUT_PERMANENT", "RATE_LIMITED"]) assert.equal(describeBiometricError(native(code)).action, "wait", code);
  for (const code of BIOMETRIC_ERROR_CODES) {
    const notice = describeBiometricError(native(code), { sensor: biometricSensor("faceid") });
    assert.ok(notice.detail.length > 10, code);
    assert.doesNotMatch(`${notice.title} ${notice.detail}`, /raw|NSOSStatus|\{0\}|\b(vous|votre|utilisez|configurez)\b/i, code);
  }
  assert.match(describeBiometricError(native("FAILED"), { sensor: biometricSensor("faceid") }).detail, /Face ID/);
  assert.match(describeBiometricError(native("FAILED"), { sensor: biometricSensor("fingerprint") }).detail, /ton empreinte/);
});

test("activation: adapted messages", () => {
  assert.match(describeBiometricError(native("CANCELLED"), { context: "enroll" }).detail, /Activation annulée/);
  assert.match(describeBiometricError(native("VAULT"), { context: "enroll" }).detail, /activation/i);
  assert.equal(describeBiometricError({ status: 401 }, { context: "enroll" }).title, "Mot de passe incorrect");
});

test("real sensor and legacy labels", () => {
  assert.equal(sensorKind({ kind: "touchid" }), "touchid");
  assert.equal(sensorKind({ label: "Face ID · ios" }), "faceid");
  assert.equal(sensorKind({ label: "Empreinte / visage · android" }), "biometric");
  assert.equal(sensorKind({ label: "Empreinte · android" }), "fingerprint");
  assert.equal(sensorKind({ label: "Reconnaissance faciale" }), "face");
  assert.equal(sensorKind({}), "biometric");
  assert.equal(biometricSensor("faceid").unlock, "Déverrouiller avec Face ID");
  assert.equal(biometricSensor("touchid").icon, "fingerprint");
  assert.equal(biometricSensor("fingerprint").unlock, "Déverrouiller avec ton empreinte");
  assert.equal(biometricSensor("face").unlock, "Déverrouiller avec ton visage");
  assert.equal(biometricSensor("biometric").unlock, "Déverrouiller avec la biométrie");
});

test("unavailability reason shown in Settings", () => {
  assert.match(biometricUnavailableReason({ reason: "NOT_ENROLLED" }), /Ajoute un visage/);
  assert.match(biometricUnavailableReason({ reason: "NO_PASSCODE" }), /code de verrouillage/);
  assert.match(biometricUnavailableReason({ reason: "LOCKOUT_PERMANENT" }), /bloquée/);
  assert.match(biometricUnavailableReason({ reason: "UNAVAILABLE" }), /capteur/);
});
