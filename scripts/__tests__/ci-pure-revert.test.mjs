// scripts/__tests__/ci-pure-revert.test.mjs
//
// Стереже швидкий шлях відкату в `.github/workflows/auto-merge.yml`
// (REVIEW.md § 11): без AI-ревю, смуги й ліміту розміру мерджиться лише PR,
// чий діф дорівнює `git revert` мерж-коміту змердженого PR. Назви гілки
// `claude/revert-*` і мітки `revert-pr` для цього мало: обидві може поставити
// будь-хто з правом запису в репо.
//
// Дві частини: поведінка `scripts/ci/pure-revert.mjs` на справжньому
// тимчасовому git-репо і форма workflow (звірка стоїть перед `tier=revert`).
//
// Run with:  node --test scripts/__tests__/ci-pure-revert.test.mjs

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { checkPureRevert } from "../ci/pure-revert.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCRIPT = resolve(__dirname, "..", "ci", "pure-revert.mjs");
const AUTO_MERGE = readFileSync(
  resolve(__dirname, "..", "..", ".github", "workflows", "auto-merge.yml"),
  "utf-8",
);

let repo;
/** sha комітів фікстури за іменем. */
const sha = {};

function git(...args) {
  return execFileSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.invalid",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.invalid",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_SYSTEM: "/dev/null",
    },
  }).trim();
}

function commit(message, files) {
  for (const [name, text] of Object.entries(files))
    writeFileSync(join(repo, name), text);
  git("add", "-A");
  git("commit", "-q", "-m", message);
  return git("rev-parse", "HEAD");
}

function check(head, merge = sha.bad) {
  return checkPureRevert({ cwd: repo, head, merge, main: "main" });
}

before(() => {
  repo = mkdtempSync(join(tmpdir(), "pure-revert-"));
  git("init", "-q", "-b", "main");
  sha.base = commit("base", {
    "app.txt": "один\nдва\nтри\n",
    "keep.txt": "лишається\n",
  });
  // «Погана зміна»: змерджений PR, який відкочують.
  sha.bad = commit("feat: bad change (#7)", {
    "app.txt": "один\nДВА\nтри\n",
    "new.txt": "новий файл\n",
  });
  // Пізніша зміна в main, не пов'язана з поганою.
  sha.later = commit("feat: later change (#8)", { "keep.txt": "оновлено\n" });

  // Чистий відкат, як його будує rollback.yml.
  git("switch", "-q", "-c", "claude/revert-7");
  git("revert", "--no-edit", sha.bad);
  sha.pure = git("rev-parse", "HEAD");

  // Той самий відкат із дописаною сторонньою зміною в тому ж коміті.
  git("switch", "-q", "-c", "tampered", sha.later);
  git("revert", "--no-commit", sha.bad);
  writeFileSync(join(repo, "keep.txt"), "підмінено\n");
  git("add", "-A");
  git("commit", "-q", "-m", "revert: bad change (#7)");
  sha.tampered = git("rev-parse", "HEAD");

  // Справжній відкат і ще один коміт поверх нього.
  git("switch", "-q", "-c", "extra", sha.pure);
  sha.extra = commit("chore: extra", { "extra.txt": "зайве\n" });

  // Довільна зміна під назвою відкату.
  git("switch", "-q", "-c", "arbitrary", sha.later);
  sha.arbitrary = commit("revert: not a revert", { "app.txt": "інше\n" });

  // Коміт, якого немає в main.
  git("switch", "-q", "-c", "side", sha.base);
  sha.side = commit("feat: never merged", { "side.txt": "поза main\n" });
  git("switch", "-q", "-c", "side-revert");
  git("revert", "--no-edit", sha.side);
  sha.sideRevert = git("rev-parse", "HEAD");

  // Гілка відкату, відведена від main до поганої зміни.
  git("switch", "-q", "-c", "stale", sha.base);
  sha.stale = commit("revert: from old main", { "stale.txt": "стара гілка\n" });

  // main пішов далі вже після створення гілки відкату.
  git("switch", "-q", "main");
  sha.newest = commit("feat: newest (#9)", { "other.txt": "ще одна зміна\n" });
});

after(() => {
  rmSync(repo, { recursive: true, force: true });
});

test("чистий revert змердженого коміту проходить", () => {
  assert.equal(check(sha.pure).status, "pure");
});

test("revert коміту-злиття (кілька батьків) проходить", () => {
  git("switch", "-q", "-c", "topic", sha.newest);
  commit("feat: topic", { "topic.txt": "з гілки\n" });
  git("switch", "-q", "main");
  git("merge", "-q", "--no-ff", "-m", "Merge topic (#10)", "topic");
  const merge = git("rev-parse", "HEAD");
  git("switch", "-q", "-c", "claude/revert-10");
  git("revert", "--no-edit", "-m", "1", merge);
  assert.equal(check(git("rev-parse", "HEAD"), merge).status, "pure");
  git("switch", "-q", "main");
});

test("revert із дописаною сторонньою зміною не проходить", () => {
  const result = check(sha.tampered);
  assert.equal(result.status, "not-pure");
  assert.match(result.reason, /відрізняється/);
});

test("другий коміт поверх справжнього відкату не проходить", () => {
  assert.equal(check(sha.extra).status, "not-pure");
});

test("довільна зміна під назвою відкату не проходить", () => {
  assert.equal(check(sha.arbitrary).status, "not-pure");
});

test("відкат коміту, якого немає в main, не проходить", () => {
  assert.equal(check(sha.sideRevert, sha.side).status, "not-pure");
});

test("гілка від main без поганої зміни не проходить", () => {
  assert.equal(check(sha.stale).status, "not-pure");
});

test("невідомий коміт: звірити не вдалося, а не відмова", () => {
  const missing = "0123456789abcdef0123456789abcdef01234567";
  assert.equal(check(missing).status, "unknown");
  assert.equal(check(sha.pure, missing).status, "unknown");
});

test("CLI: коди виходу 0, 1 і 2", () => {
  const run = (head) =>
    spawnSync(
      process.execPath,
      [
        SCRIPT,
        "--cwd",
        repo,
        "--main",
        "main",
        "--head",
        head,
        "--merge",
        sha.bad,
      ],
      { encoding: "utf8" },
    ).status;
  assert.equal(run(sha.pure), 0);
  assert.equal(run(sha.arbitrary), 1);
  assert.equal(run("0123456789abcdef0123456789abcdef01234567"), 2);
});

test("auto-merge.yml: смуга revert ставиться лише після звірки", () => {
  assert.match(AUTO_MERGE, /node scripts\/ci\/pure-revert\.mjs --head/);
  // Єдине місце, де PR отримує смугу revert: гілка `0)` після pure_revert.
  const assignments = AUTO_MERGE.match(/tier=revert/g) ?? [];
  assert.equal(assignments.length, 1);
  assert.match(
    AUTO_MERGE,
    /why=\$\(pure_revert "\$ref" "\$sha"\) \|\| rc=\$\?\n\s+case "\$rc" in\n\s+0\) tier=revert ;;/,
  );
});

test("auto-merge.yml: відкат відкату швидким шляхом не йде", () => {
  // Та сама межа, що в rollback.yml: інакше чистий revert revert-PR повернув
  // би в main уже відкочену зміну без ревю.
  assert.match(AUTO_MERGE, /\(\.title \| test\("\^revert"; "i"\)\)/);
  assert.match(
    AUTO_MERGE,
    /\.head\.ref \| startswith\("claude\/revert-"\)\)\),/,
  );
  assert.match(
    AUTO_MERGE,
    /\[ "\$is_revert" = "false" \] \|\| \{ echo "[^"]+"; return 1; \}/,
  );
});

test("auto-merge.yml: скрипт звірки береться з main, не з гілки PR", () => {
  const checkout = AUTO_MERGE.split("\n      - ").find((step) =>
    step.startsWith("uses: actions/checkout@"),
  );
  assert.ok(checkout, "крок checkout має існувати");
  assert.match(checkout, /\n\s+ref: main\n/);
  assert.match(checkout, /\n\s+fetch-depth: 0\n/);
});
