// @vitest-environment jsdom
/**
 * Last validated: 2026-12-15
 * Status: Active
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/api", async () => {
  const actual =
    await vi.importActual<typeof import("@shared/api")>("@shared/api");
  return { ...actual, nutritionApi: { analyzeLabel: vi.fn() } };
});
vi.mock("../../lib/fileToBase64", () => ({
  fileToBase64: vi.fn(() => Promise.resolve("BASE64")),
}));
const compressImageFileMock = vi.hoisted(() => vi.fn());
vi.mock("@shared/lib/media/compressImage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/lib/media/compressImage")>()),
  compressImageFile: compressImageFileMock,
}));

import { nutritionApi } from "@shared/api";
import { LabelPhotoButton } from "./LabelPhotoButton";

const analyzeLabel = nutritionApi.analyzeLabel as unknown as ReturnType<
  typeof vi.fn
>;

function pick(file: File) {
  fireEvent.change(screen.getByTestId("label-photo-input"), {
    target: { files: [file] },
  });
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("LabelPhotoButton", () => {
  it("HEIC, який браузер не перекодував, не йде на сервер (GPS у метаданих)", async () => {
    compressImageFileMock.mockResolvedValueOnce(null);
    const onRecognized = vi.fn();
    render(<LabelPhotoButton onRecognized={onRecognized} />);

    pick(
      new File([new Uint8Array(1000)], "label.heic", { type: "image/heic" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Не можу підготувати це фото (HEIC). Обери JPEG чи PNG або зроби скріншот.",
    );
    expect(analyzeLabel).not.toHaveBeenCalled();
    expect(onRecognized).not.toHaveBeenCalled();
  });

  it("перекодований JPEG іде на розпізнавання", async () => {
    const jpeg = new File([new Uint8Array(1000)], "label.jpg", {
      type: "image/jpeg",
    });
    compressImageFileMock.mockResolvedValueOnce(jpeg);
    const label = { name: "Кефір", brand: null, kcal_100g: 51 };
    analyzeLabel.mockResolvedValueOnce({ isLabel: true, label });
    const onRecognized = vi.fn();
    render(<LabelPhotoButton onRecognized={onRecognized} />);

    pick(
      new File([new Uint8Array(1000)], "label.heic", { type: "image/heic" }),
    );

    await waitFor(() => expect(onRecognized).toHaveBeenCalledWith(label));
    expect(analyzeLabel).toHaveBeenCalledWith({
      image_base64: "BASE64",
      mime_type: "image/jpeg",
      locale: "uk-UA",
    });
  });
});
