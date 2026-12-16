// scripts/__tests__/ci-ai-review-retry.test.mjs
//
// Тести для повтору мовчазної спроби в `.github/workflows/ai-review.yml`
// (REVIEW.md § 9).
//
// Що тут стережеться і чому:
//
//   1. Рецензент тричі завершив роботу успішно, але без коментаря і без
//      вердикту (#1894, двічі #1901). Джоба сама запускає його ще раз, рівно
//      один раз і лише коли перша спроба завершилась успішно.
//   2. Обидві спроби отримують той самий промпт і ті самі дозволені
//      інструменти: другий виклик не має власної копії тексту.
//   3. Транскрипт першої спроби йде в артефакт публічного репо, тому значення
//      токенів і рядки, схожі на токени, вичищаються до завантаження.
//
// Скрипти кроків беруться з воркфлоу і виконуються як є; підмінюються лише
// шляхи в `/tmp`. Парсер рядковий і без залежностей, як у сусідніх ci-*-тестах.
//
// Run with:  node --test scripts/__tests__/ci-ai-review-retry.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const AI_REVIEW = readFileSync(
  resolve(__dirname, "..", "..", ".github", "workflows", "ai-review.yml"),
  "utf-8",
);

const STEPS = AI_REVIEW.slice(AI_REVIEW.indexOf("\n    steps:\n"))
  .split("\n      - ")
  .slice(1);

function step(marker) {
  const found = STEPS.filter((body) => body.startsWith(marker));
  assert.equal(found.length, 1, `крок «${marker}» має бути рівно один`);
  return found[0];
}

/** Скрипт `run: |` кроку без 10 пробілів відступу. */
function runScript(body) {
  const start = body.indexOf("\n        run: |\n");
  assert.notEqual(start, -1, "крок має блок run");
  const lines = body.slice(start + "\n        run: |\n".length).split("\n");
  const script = [];
  for (const line of lines) {
    if (line !== "" && !line.startsWith("          ")) break;
    script.push(line.slice(10));
  }
  return script.join("\n");
}

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), "ai-review-retry-"));
  return {
    dir,
    output: join(dir, "github-output"),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

function bash(script, env) {
  return execFileSync("bash", ["-e", "-c", script], {
    env: { PATH: process.env.PATH, ...env },
    encoding: "utf-8",
  });
}

const ACTION = "uses: anthropics/claude-code-action@";
const actionSteps = STEPS.filter(
  (body) => body.startsWith(ACTION) || body.includes(`\n        ${ACTION}`),
);

test("рецензента викликають двічі з однаковими входами", () => {
  assert.equal(actionSteps.length, 2, "перша спроба і один повтор");
  for (const body of actionSteps) {
    assert.match(
      body,
      /\n {10}prompt: \$\{\{ steps\.prompt\.outputs\.text \}\}\n/,
    );
    assert.match(body, /\n {10}claude_args: \$\{\{ env\.REVIEWER_ARGS \}\}\n/);
    assert.match(body, /\n {10}github_token: \$\{\{ github\.token \}\}\n/);
  }
  const [first, retry] = actionSteps;
  const inputs = (body) =>
    body
      .slice(body.indexOf("\n        with:\n") + 1)
      .split("\n")
      .slice(1)
      .filter((line) => line.startsWith("          "));
  assert.equal(inputs(first).length, 5);
  assert.deepEqual(inputs(first), inputs(retry));
});

test("повтор іде лише після мовчазної успішної спроби і не на скасованій джобі", () => {
  const [first, retry] = actionSteps;
  assert.match(first, /\n {8}id: review\n/);
  assert.match(
    retry,
    /\n {8}if: \$\{\{ !cancelled\(\) && steps\.silent\.outputs\.retry == 'true' \}\}\n/,
  );
  const silent = step("name: Keep the transcript of a silent attempt");
  assert.match(
    silent,
    /\n {8}if: \$\{\{ !cancelled\(\) && steps\.gate\.outputs\.run == 'true' \}\}\n/,
  );
  assert.match(
    silent,
    /\n {10}REVIEW_OUTCOME: \$\{\{ steps\.review\.outcome \}\}\n/,
  );
});

test("порядок кроків: промпт, спроба, транскрипт, артефакт, повтор, вердикт", () => {
  const order = [
    "name: Compose the reviewer prompt",
    ACTION,
    "name: Keep the transcript of a silent attempt",
    "name: Upload the transcript of a silent attempt",
    "name: Retry a silent review once",
    "name: Publish verdict status",
  ].map((marker) => STEPS.findIndex((body) => body.startsWith(marker)));
  assert.ok(!order.includes(-1), `усі кроки мають існувати: ${order}`);
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  );
});

test("артефакт вантажиться лише коли транскрипт збережено", () => {
  const upload = step("name: Upload the transcript of a silent attempt");
  assert.match(
    upload,
    /\n {8}if: \$\{\{ !cancelled\(\) && steps\.silent\.outputs\.saved == 'true' \}\}\n/,
  );
  assert.match(upload, /\n {8}uses: actions\/upload-artifact@[0-9a-f]{40}\n/);
  assert.match(upload, /\n {10}path: \/tmp\/ai-review-silent\/\n/);
});

test("крок збирає промпт з номером PR і назвою репо", () => {
  const box = sandbox();
  try {
    bash(runScript(step("name: Compose the reviewer prompt")), {
      GITHUB_OUTPUT: box.output,
      PR_NUMBER: "1234",
      GITHUB_REPOSITORY: "owner/repo",
    });
    const out = readFileSync(box.output, "utf-8").split("\n");
    assert.equal(out[0], "text<<AI_REVIEW_PROMPT_END");
    assert.equal(out[1], "REPO: owner/repo");
    assert.equal(out[2], "PR NUMBER: 1234");
    assert.equal(out.at(-2), "AI_REVIEW_PROMPT_END");
    const text = out.slice(1, -2).join("\n");
    assert.ok(!text.includes("__PR__") && !text.includes("__REPO__"));
    assert.ok(text.includes("`gh pr diff 1234`"));
    assert.ok(
      text.includes("gh pr comment 1234 --body-file /tmp/ai-review.md"),
    );
    assert.ok(text.includes("`/tmp/ai-review-verdict`"));
    assert.ok(!text.includes("AI_REVIEW_PROMPT_END"));
  } finally {
    box.cleanup();
  }
});

/** Скрипт кроку з транскриптом, де `/tmp/ai-review*` живе в пісочниці. */
function silentScript(dir) {
  return runScript(step("name: Keep the transcript of a silent attempt"))
    .replaceAll("/tmp/ai-review-verdict", join(dir, "verdict"))
    .replaceAll("/tmp/ai-review-silent", join(dir, "silent"));
}

function runSilent({ verdict, transcript, outcome, viaOutput = false }) {
  const box = sandbox();
  const runnerTemp = join(box.dir, "runner-temp");
  execFileSync("mkdir", ["-p", runnerTemp]);
  if (verdict !== undefined) writeFileSync(join(box.dir, "verdict"), verdict);
  const execFile = join(
    runnerTemp,
    viaOutput ? "elsewhere.json" : "claude-execution-output.json",
  );
  if (transcript !== undefined) writeFileSync(execFile, transcript);
  writeFileSync(box.output, "");
  bash(silentScript(box.dir), {
    GITHUB_OUTPUT: box.output,
    RUNNER_TEMP: runnerTemp,
    EXEC_FILE: viaOutput ? execFile : "",
    REVIEW_OUTCOME: outcome,
    CLAUDE_TOKEN: "sk-ant-oat01-EXACTVALUEOFTHESECRET0123456789",
    JOB_TOKEN: "ghs_EXACTJOBTOKEN0123456789abcdefghij",
  });
  const saved = join(box.dir, "silent", "attempt-1.json");
  const result = {
    output: readFileSync(box.output, "utf-8"),
    saved: existsSync(saved) ? readFileSync(saved, "utf-8") : null,
  };
  box.cleanup();
  return result;
}

test("вердикт pass або fail: ні транскрипту, ні повтору", () => {
  for (const verdict of ["pass\n", " fail \n"]) {
    const { output, saved } = runSilent({
      verdict,
      transcript: "[]",
      outcome: "success",
    });
    assert.equal(output, "");
    assert.equal(saved, null);
  }
});

test("немає вердикту після успішної спроби: транскрипт і повтор", () => {
  for (const verdict of [undefined, "", "maybe\n"]) {
    const { output, saved } = runSilent({
      verdict,
      transcript: '[{"type":"result"}]',
      outcome: "success",
    });
    assert.equal(output, "saved=true\nretry=true\n");
    assert.equal(saved, '[{"type":"result"}]');
  }
});

test("action впав: транскрипт зберігається, повтору немає", () => {
  const { output, saved } = runSilent({
    transcript: "[]",
    outcome: "failure",
  });
  assert.equal(output, "saved=true\n");
  assert.equal(saved, "[]");
});

test("транскрипту немає: повтор усе одно йде", () => {
  const { output, saved } = runSilent({ outcome: "success" });
  assert.equal(output, "retry=true\n");
  assert.equal(saved, null);
});

test("шлях транскрипту береться з виходу action, коли він є", () => {
  const { output, saved } = runSilent({
    transcript: '["from output"]',
    outcome: "success",
    viaOutput: true,
  });
  assert.equal(output, "saved=true\nretry=true\n");
  assert.equal(saved, '["from output"]');
});

test("токени вичищаються з транскрипту", () => {
  const transcript = JSON.stringify([
    { text: "claude sk-ant-oat01-EXACTVALUEOFTHESECRET0123456789 end" },
    { text: "job ghs_EXACTJOBTOKEN0123456789abcdefghij end" },
    {
      text: "url https://x-access-token:ghs_OTHERTOKEN0123456789abcdefghijkl@github.com/o/r",
    },
    { text: "pat github_pat_11ABCDEFG0123456789_abcdefghijklmnop end" },
    { text: "other sk-ant-api03-ANOTHERKEY0123456789abcdef end" },
    { text: "звичайний текст: ghost_story, sk-ant, ghp_short" },
  ]);
  const { saved } = runSilent({ transcript, outcome: "success" });
  for (const leaked of [
    "EXACTVALUEOFTHESECRET",
    "EXACTJOBTOKEN",
    "OTHERTOKEN",
    "github_pat_11",
    "ANOTHERKEY",
  ]) {
    assert.ok(!saved.includes(leaked), `${leaked} має бути вичищено`);
  }
  assert.ok(saved.includes("звичайний текст: ghost_story, sk-ant, ghp_short"));
  assert.doesNotThrow(() => JSON.parse(saved));
});
