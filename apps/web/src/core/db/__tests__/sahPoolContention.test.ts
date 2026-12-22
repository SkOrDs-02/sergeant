/**
 * @vitest-environment node
 * @status Active
 *
 * Зайнятий SAH-пул (iPhone, Sentry SERGEANT-WEB-1V, 2026-12-22): невдале
 * встановлення пулу не має ні видаляти файли бази, ні лишати за собою
 * відкритих дескрипторів, які заблокують наступну спробу. Перевіряємо
 * справжній sqlite-wasm (патч `patches/@sqlite.org__sqlite-wasm@*.patch`)
 * на фейковому OPFS з ексклюзивними локами.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

type InitModule = typeof import("@sqlite.org/sqlite-wasm").default;

// У Node пакет віддає `node.mjs` без SAH-пулу, тож беремо браузерну збірку
// (ту саму, що їде у воркер) напряму з диска.
const DIST = path.join(
  path.dirname(
    createRequire(import.meta.url).resolve(
      "@sqlite.org/sqlite-wasm/package.json",
    ),
  ),
  "dist",
);
const wasmBinary = readFileSync(path.join(DIST, "sqlite3.wasm"));

const DIRECTORY = "/sergeant/sqlite";

class FakeFile {
  readonly kind = "file";
  data = new Uint8Array(0);
  locked = false;
  /** Скільки мс триває взяття дескриптора: пул бере їх паралельно. */
  delayMs = 0;

  createSyncAccessHandle = async () => {
    await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    if (this.locked) {
      throw new DOMException(
        "The object is in an invalid state.",
        "InvalidStateError",
      );
    }
    this.locked = true;
    return {
      read: (buffer: Uint8Array, { at }: { at: number }) => {
        const chunk = this.data.subarray(at, at + buffer.byteLength);
        new Uint8Array(buffer.buffer, buffer.byteOffset).set(chunk);
        return chunk.byteLength;
      },
      write: (buffer: Uint8Array, { at }: { at: number }) => {
        const bytes = new Uint8Array(
          buffer.buffer,
          buffer.byteOffset,
          buffer.byteLength,
        );
        const end = at + bytes.byteLength;
        if (end > this.data.byteLength) this.resize(end);
        this.data.set(bytes, at);
        return bytes.byteLength;
      },
      truncate: (size: number) => this.resize(size),
      getSize: () => this.data.byteLength,
      flush: () => undefined,
      close: () => {
        this.locked = false;
      },
    };
  };

  private resize(size: number): void {
    const next = new Uint8Array(size);
    next.set(this.data.subarray(0, size));
    this.data = next;
  }
}

class FakeDirectory {
  readonly kind = "directory";
  readonly entries = new Map<string, FakeDirectory | FakeFile>();
  constructor(readonly name = "") {}

  async getDirectoryHandle(name: string) {
    const found = this.entries.get(name) ?? new FakeDirectory(name);
    this.entries.set(name, found);
    return found;
  }
  async getFileHandle(name: string) {
    const found = this.entries.get(name) ?? new FakeFile();
    this.entries.set(name, found);
    return found;
  }
  async removeEntry(name: string) {
    this.entries.delete(name);
  }
  async *[Symbol.asyncIterator]() {
    yield* this.entries;
  }
  files(): FakeFile[] {
    return [...this.entries.values()].flatMap((entry) =>
      entry instanceof FakeFile ? [entry] : entry.files(),
    );
  }
}

let root: FakeDirectory;

/** Кожен виклик - окремий екземпляр wasm, як у новому воркері. */
async function installPool() {
  const { default: init } = (await import(
    /* @vite-ignore */ pathToFileURL(path.join(DIST, "index.mjs")).href
  )) as { default: (options: object) => ReturnType<InitModule> };
  const sqlite3 = await init({ wasmBinary });
  return sqlite3.installOpfsSAHPoolVfs({
    directory: DIRECTORY,
    initialCapacity: 6,
  });
}

beforeEach(() => {
  root = new FakeDirectory();
  class FileHandleApi {
    createSyncAccessHandle() {}
  }
  vi.stubGlobal("FileSystemHandle", class {});
  vi.stubGlobal("FileSystemDirectoryHandle", FakeDirectory);
  vi.stubGlobal("FileSystemFileHandle", FileHandleApi);
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => root } });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("зайнятий пул не стирає базу й не лишає локів наступній спробі", async () => {
  const first = await installPool();
  const db = new first.OpfsSAHPoolDb("/sergeant-user.db");
  db.exec("CREATE TABLE t(v); INSERT INTO t VALUES ('жива')");
  db.close();
  first.pauseVfs();

  const files = root.files();
  expect(files.length).toBeGreaterThanOrEqual(6);
  // Один файл ще тримає воркер попередньої сторінки; решта відкриваються
  // повільніше, тобто вже ПІСЛЯ першої відмови.
  const [held, ...rest] = files;
  held!.locked = true;
  for (const file of rest) file.delayMs = 20;

  await expect(installPool()).rejects.toMatchObject({
    name: "InvalidStateError",
  });
  await new Promise((resolve) => setTimeout(resolve, 60));

  expect(root.files()).toHaveLength(files.length);
  expect(rest.filter((file) => file.locked)).toHaveLength(0);

  held!.locked = false;
  const again = await installPool();
  const reopened = new again.OpfsSAHPoolDb("/sergeant-user.db");
  expect(reopened.selectValue("SELECT v FROM t")).toBe("жива");
  reopened.close();
});
