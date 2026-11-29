import { describe, expect, it } from "vitest";
import { webcrypto } from "node:crypto";
import {
  BackupCorruptedError,
  BackupWrongPasswordError,
  decryptBlobToJson,
  encryptJsonToBlob,
} from "./nutritionCloudBackup";

describe("nutritionCloudBackup", () => {
  it("encrypts and decrypts JSON payload", async () => {
    if (!globalThis.crypto) globalThis.crypto = webcrypto as unknown as Crypto;
    const payload = { kind: "hub-nutrition-backup", schemaVersion: 1, x: 1 };
    const blob = await encryptJsonToBlob(payload, "pass");
    const out = await decryptBlobToJson(blob, "pass");
    expect(out).toEqual(payload);
  });

  it("fails to decrypt with wrong passphrase", async () => {
    if (!globalThis.crypto) globalThis.crypto = webcrypto as unknown as Crypto;
    const payload = { x: 1 };
    const blob = await encryptJsonToBlob(payload, "pass");
    const err = await decryptBlobToJson(blob, "wrong").catch((e) => e);
    expect(err).toBeInstanceOf(BackupWrongPasswordError);
    expect((err as Error).message).toContain("Невірний пароль");
  });

  it("розрізняє пошкоджений конверт і невірний пароль", async () => {
    if (!globalThis.crypto) globalThis.crypto = webcrypto as unknown as Crypto;
    const blob = await encryptJsonToBlob({ x: 1 }, "pass");
    const broken = { ...blob, iv_b64: "***" };
    await expect(decryptBlobToJson(broken, "pass")).rejects.toBeInstanceOf(
      BackupCorruptedError,
    );
  });
});
