// @vitest-environment jsdom
/**
 * Last validated: 2026-11-29
 * Status: Active
 * Справжній `InputDialog`: на кроці «Повтори пароль» поле порожнє, одруківка
 * не підтверджується.
 */
import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../core/access/useCanUse", () => ({
  useAccessGuard: () => (_f: unknown, run: () => void) => run(),
}));
const encrypt = vi.fn();
vi.mock("../lib/nutritionCloudBackup", () => ({
  encryptJsonToBlob: (...a: unknown[]) => encrypt(...a),
  decryptBlobToJson: vi.fn(),
}));
vi.mock("@shared/api", async () => {
  const actual =
    await vi.importActual<typeof import("@shared/api")>("@shared/api");
  return {
    ...actual,
    nutritionApi: { backupUpload: vi.fn(), backupDownload: vi.fn() },
  };
});
vi.mock("../domain/nutritionBackup", () => ({
  buildNutritionBackupPayload: () => ({ version: 1, data: {} }),
  applyNutritionBackupPayload: vi.fn(),
}));

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BackupPasswordDialog } from "./BackupPasswordDialog";
import { useNutritionCloudBackup } from "../hooks/useNutritionCloudBackup";
import type { BackupPasswordDialogState } from "../hooks/useNutritionUiState";

function Harness() {
  const [dialog, setDialog] = useState<BackupPasswordDialogState | null>(null);
  const { uploadCloudBackup, handleBackupPasswordConfirm } =
    useNutritionCloudBackup({
      toast: { success: vi.fn() },
      setErr: vi.fn(),
      setDenial: vi.fn(),
      cloudBackupBusy: false,
      setCloudBackupBusy: vi.fn(),
      backupPasswordDialog: dialog,
      setBackupPasswordDialog: setDialog,
      setRestoreConfirm: vi.fn(),
    });
  return (
    <>
      <button onClick={uploadCloudBackup}>start</button>
      <BackupPasswordDialog
        dialog={dialog}
        onConfirm={handleBackupPasswordConfirm}
        onCancel={() => setDialog(null)}
      />
    </>
  );
}

function renderHarness() {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>,
  );
}

const field = () => screen.getByPlaceholderText("Пароль") as HTMLInputElement;

describe("BackupPasswordDialog — повтор пароля", () => {
  it("поле повтору порожнє, а одруківка не шифрує", async () => {
    renderHarness();
    fireEvent.click(screen.getByText("start"));
    await waitFor(() => expect(field()).toBeInTheDocument());
    fireEvent.change(field(), { target: { value: "s3cret" } });
    fireEvent.click(screen.getByRole("button", { name: "Далі" }));

    await screen.findByText("Повтори пароль");
    expect(field().value).toBe("");

    fireEvent.change(field(), { target: { value: "s3crat" } });
    fireEvent.click(screen.getByRole("button", { name: "Зашифрувати" }));

    await screen.findByText(/Паролі не збіглись/);
    expect(field().value).toBe("");
    expect(encrypt).not.toHaveBeenCalled();
  });
});
