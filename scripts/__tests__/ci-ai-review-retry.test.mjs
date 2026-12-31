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
//   3. Транскрипт першої спроби йде в артефакт публічного репо, а рецензент
//      має Read. Тому копія скорочена за білим списком: вміст прочитаних
//      файлів не йде взагалі, токени і JWT вичищаються, а джоба не має
//      `id-token: write`.
//   4. Причини мовчання з 150 транскриптів (19-30 грудня 2026) не
//      повертаються: лінзи не йдуть у фон, рецензент сам нічого не публікує
//      (це робить джоба), а вичерпаний ліміт підписки видно в статусі і
//      повтору він не запускає.
//
// Скрипти кроків беруться з воркфлоу і виконуються як є; підмінюються лише
// шляхи в `/tmp`. Парсер рядковий і без залежностей, як у сусідніх ci-*-тестах.
//
// Run with:  node --test scripts/__tests__/ci-ai-review-retry.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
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
  assert.equal(inputs(first).length, 6);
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
    "name: Publish review summary",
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
    assert.ok(!text.includes("gh pr comment"), "коментар публікує джоба");
    assert.ok(text.includes("`/tmp/ai-review.md`"));
    assert.ok(text.includes("`/tmp/ai-review-verdict`"));
    assert.ok(!text.includes("AI_REVIEW_PROMPT_END"));
  } finally {
    box.cleanup();
  }
});

/** Скрипт кроку, де `/tmp/ai-review*` живе в пісочниці. */
function sandboxed(name, dir) {
  return runScript(step(`name: ${name}`))
    .replaceAll("/tmp/ai-review-verdict", join(dir, "verdict"))
    .replaceAll("/tmp/ai-review-silent", join(dir, "silent"))
    .replaceAll("/tmp/ai-review-comment.md", join(dir, "comment.md"))
    .replaceAll("/tmp/ai-review.md", join(dir, "summary.md"));
}

function runSilent({
  verdict,
  summary = "Підсумок\n",
  transcript,
  outcome,
  viaOutput = false,
  extraEnv = {},
}) {
  const box = sandbox();
  const runnerTemp = join(box.dir, "runner-temp");
  execFileSync("mkdir", ["-p", runnerTemp]);
  if (verdict !== undefined) writeFileSync(join(box.dir, "verdict"), verdict);
  writeFileSync(join(box.dir, "summary.md"), summary);
  const execFile = join(
    runnerTemp,
    viaOutput ? "elsewhere.json" : "claude-execution-output.json",
  );
  if (transcript !== undefined) writeFileSync(execFile, transcript);
  writeFileSync(box.output, "");
  bash(sandboxed("Keep the transcript of a silent attempt", box.dir), {
    GITHUB_OUTPUT: box.output,
    RUNNER_TEMP: runnerTemp,
    EXEC_FILE: viaOutput ? execFile : "",
    REVIEW_OUTCOME: outcome,
    CLAUDE_TOKEN: "sk-ant-oat01-EXACTVALUEOFTHESECRET0123456789",
    JOB_TOKEN: "ghs_EXACTJOBTOKEN0123456789abcdefghij",
    ...extraEnv,
  });
  const saved = join(box.dir, "silent", "attempt-1.json");
  const result = {
    output: readFileSync(box.output, "utf-8"),
    saved: existsSync(saved) ? readFileSync(saved, "utf-8") : null,
    left: ["verdict", "summary.md"].filter((name) =>
      existsSync(join(box.dir, name)),
    ),
  };
  box.cleanup();
  return result;
}

const RESULT = JSON.stringify([{ type: "result", subtype: "success" }]);

test("вердикт pass або fail: ні транскрипту, ні повтору", () => {
  for (const verdict of ["pass\n", " fail \n"]) {
    const { output, saved } = runSilent({
      verdict,
      transcript: RESULT,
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
      transcript: RESULT,
      outcome: "success",
    });
    assert.equal(output, "saved=true\nretry=true\n");
    assert.deepEqual(JSON.parse(saved), [
      { type: "result", subtype: "success" },
    ]);
  }
});

test("вердикт без підсумку: спроба мовчазна, неповну пару прибрано", () => {
  const { output, left } = runSilent({
    verdict: "pass\n",
    summary: "",
    transcript: RESULT,
    outcome: "success",
  });
  assert.equal(output, "saved=true\nretry=true\n");
  assert.deepEqual(left, []);
});

const LIMIT = JSON.stringify([
  {
    type: "result",
    subtype: "success",
    result: "You've hit your weekly limit · resets Dec 23, 7pm (UTC)",
  },
]);

test("ліміт підписки: транскрипт зберігається, марного повтору немає", () => {
  const { output } = runSilent({ transcript: LIMIT, outcome: "success" });
  assert.equal(output, "saved=true\n");
});

test("лінзи не йдуть у фон, а рецензент не може публікувати коментар", () => {
  const env = AI_REVIEW.slice(
    AI_REVIEW.indexOf("\n    env:\n"),
    AI_REVIEW.indexOf("\n    steps:\n"),
  );
  assert.match(env, /\n {6}CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1"\n/);
  const allowed = env.match(/--allowedTools "([^"]*)"/)?.[1].split(",");
  assert.ok(allowed?.includes("Write"), "файли пише інструмент Write");
  assert.ok(!allowed.some((rule) => rule.startsWith("Bash(gh pr comment")));
});

/** Кроки публікації з файлами рецензента; `gh` записує свої аргументи. */
function runPublish({ verdict, summary, transcript }) {
  const box = sandbox();
  try {
    if (verdict !== undefined) writeFileSync(join(box.dir, "verdict"), verdict);
    if (summary !== undefined)
      writeFileSync(join(box.dir, "summary.md"), summary);
    if (transcript !== undefined)
      writeFileSync(join(box.dir, "claude-execution-output.json"), transcript);
    const log = join(box.dir, "gh.log");
    writeFileSync(log, "");
    writeFileSync(
      join(box.dir, "gh"),
      `#!/usr/bin/env bash\nprintf '%s\\n' "$@" >> "${log}"\n`,
    );
    chmodSync(join(box.dir, "gh"), 0o755);
    for (const name of ["Publish review summary", "Publish verdict status"]) {
      bash(sandboxed(name, box.dir), {
        PATH: `${box.dir}:${process.env.PATH}`,
        RUNNER_TEMP: box.dir,
        GITHUB_REPOSITORY: "o/r",
        GITHUB_SERVER_URL: "https://github.com",
        GITHUB_RUN_ID: "1",
        PR_NUMBER: "7",
        SHA: "abc",
      });
    }
    const comment = join(box.dir, "comment.md");
    return {
      log: readFileSync(log, "utf-8"),
      comment: existsSync(comment) ? readFileSync(comment, "utf-8") : null,
    };
  } finally {
    box.cleanup();
  }
}

test("джоба публікує підсумок з маркером і статус за вердиктом", () => {
  const marker = "<!-- sergeant-ai-review -->\n";
  for (const [verdict, state] of [
    ["pass\n", "success"],
    ["fail", "failure"],
  ]) {
    for (const summary of [`${marker}## AI review\n`, "## AI review\n"]) {
      const { log, comment } = runPublish({ verdict, summary });
      assert.equal(comment, `${marker}## AI review\n`);
      assert.match(log, /^repos\/o\/r\/issues\/7\/comments$/m);
      assert.match(log, new RegExp(`^state=${state}$`, "m"));
    }
  }
});

test("без підсумку вердикт не зараховується і коментаря немає", () => {
  const { log, comment } = runPublish({ verdict: "pass" });
  assert.equal(comment, null);
  assert.match(log, /^state=error$/m);
  assert.match(log, /^description=Рецензент не записав вердикт$/m);
});

test("вичерпаний ліміт видно в описі статусу", () => {
  const { log } = runPublish({ transcript: LIMIT });
  assert.match(log, /^state=error$/m);
  assert.match(
    log,
    /^description=Ліміт Claude вичерпано: .*weekly limit · resets Dec 23, 7pm \(UTC\)$/m,
  );
});

test("action впав: транскрипт зберігається, повтору немає", () => {
  const { output, saved } = runSilent({
    transcript: RESULT,
    outcome: "failure",
  });
  assert.equal(output, "saved=true\n");
  assert.notEqual(saved, null);
});

test("транскрипту немає: повтор усе одно йде", () => {
  const { output, saved } = runSilent({ outcome: "success" });
  assert.equal(output, "retry=true\n");
  assert.equal(saved, null);
});

test("зіпсований транскрипт: артефакту немає, повтор іде", () => {
  const { output, saved } = runSilent({
    transcript: "{не json",
    outcome: "success",
  });
  assert.equal(output, "retry=true\n");
  assert.equal(saved, null);
});

test("шлях транскрипту береться з виходу action, коли він є", () => {
  const { output, saved } = runSilent({
    transcript: RESULT,
    outcome: "success",
    viaOutput: true,
  });
  assert.equal(output, "saved=true\nretry=true\n");
  assert.notEqual(saved, null);
});

// Несправжній JWT збирається на льоту, щоб сканер секретів не бачив літерала.
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const JWT = [
  b64({ alg: "RS256" }),
  b64({ sub: "repo:owner/repo" }),
  "c2ln",
].join(".");

/** Мовчазна спроба: рецензент читав файли, запускав лінзу і замовк. */
const SILENT_RUN = [
  { type: "system", subtype: "init", model: "claude-sonnet-5-5", cwd: "/x" },
  {
    type: "assistant",
    message: {
      stop_reason: "tool_use",
      content: [
        { type: "text", text: "Читаю рубрику." },
        {
          type: "tool_use",
          id: "t1",
          name: "Read",
          input: { file_path: "/proc/self/environ" },
        },
        {
          type: "tool_use",
          id: "t2",
          name: "Agent",
          input: { subagent_type: "security-reviewer", prompt: "PR 1" },
        },
        {
          type: "tool_use",
          id: "t3",
          name: "Bash",
          input: { command: "gh pr view 1 --json title" },
        },
      ],
    },
  },
  {
    type: "user",
    message: {
      content: [
        {
          type: "tool_result",
          tool_use_id: "t1",
          content: `ACTIONS_ID_TOKEN_REQUEST_TOKEN=${JWT}\0SECRET_FILE_BODY`,
        },
        {
          type: "tool_result",
          tool_use_id: "t2",
          content: [{ type: "text", text: "Async agent launched" }],
        },
        {
          type: "tool_result",
          tool_use_id: "t3",
          is_error: true,
          content: `denied ghs_OTHERTOKEN0123456789abcdefghijkl ${JWT}`,
        },
      ],
    },
  },
  {
    type: "assistant",
    message: {
      stop_reason: "end_turn",
      content: [
        {
          type: "text",
          text: "Чекаю лінзи. sk-ant-oat01-EXACTVALUEOFTHESECRET0123456789 ghs_EXACTJOBTOKEN0123456789abcdefghij github_pat_11ABCDEFG0123456789_abcdefghijklmnop ghost_story sk-ant ghp_short",
        },
      ],
    },
  },
  {
    type: "result",
    subtype: "success",
    is_error: false,
    num_turns: 11,
    duration_ms: 42441,
    result: "Чекаю лінзи.",
    total_cost_usd: 0.36,
  },
];

test("у копію йде текст рецензента і виклики, а не вміст прочитаних файлів", () => {
  const { saved } = runSilent({
    transcript: JSON.stringify(SILENT_RUN),
    outcome: "success",
    extraEnv: { ACTIONS_RESULTS_URL: "https://results.example/SECRETPATH" },
  });
  const messages = JSON.parse(saved);
  assert.deepEqual(messages[0], {
    type: "system",
    subtype: "init",
    model: "claude-sonnet-5-5",
  });
  const [text, read, agent, bashCall] = messages[1].content;
  assert.deepEqual(text, { type: "text", text: "Читаю рубрику." });
  assert.equal(read.name, "Read");
  assert.equal(read.input, '{"file_path":"/proc/self/environ"}');
  assert.equal(agent.name, "Agent");
  assert.equal(bashCall.input, '{"command":"gh pr view 1 --json title"}');
  assert.equal(messages[1].stop_reason, "tool_use");

  const [readResult, agentResult, bashResult] = messages[2].content;
  assert.deepEqual(Object.keys(readResult).sort(), [
    "is_error",
    "length",
    "tool",
    "tool_use_id",
    "type",
  ]);
  assert.equal(readResult.tool, "Read");
  assert.ok(agentResult.preview.includes("Async agent launched"));
  assert.equal(bashResult.is_error, true);
  assert.equal(bashResult.preview, "denied *** ***");

  assert.equal(messages[3].stop_reason, "end_turn");
  assert.equal(
    messages[3].content[0].text,
    "Чекаю лінзи. *** *** *** ghost_story sk-ant ghp_short",
  );
  assert.deepEqual(messages[4], {
    type: "result",
    subtype: "success",
    is_error: false,
    num_turns: 11,
    duration_ms: 42441,
    result: "Чекаю лінзи.",
  });

  for (const leaked of [
    "SECRET_FILE_BODY",
    "eyJ",
    "EXACTVALUEOFTHESECRET",
    "EXACTJOBTOKEN",
    "OTHERTOKEN",
    "github_pat_11",
  ]) {
    assert.ok(!saved.includes(leaked), `${leaked} не має потрапити в копію`);
  }
});

test("значення змінних ACTIONS_* вичищаються, довгий текст обрізається", () => {
  const transcript = JSON.stringify([
    {
      type: "assistant",
      message: {
        content: [
          { type: "text", text: "url https://results.example/SECRETPATH end" },
          { type: "text", text: "я".repeat(5000) },
        ],
      },
    },
  ]);
  const { saved } = runSilent({
    transcript,
    outcome: "success",
    extraEnv: { ACTIONS_RESULTS_URL: "https://results.example/SECRETPATH" },
  });
  const [message] = JSON.parse(saved);
  assert.equal(message.content[0].text, "url *** end");
  assert.equal(message.content[1].text, `${"я".repeat(4000)} [ще 1000]`);
});

test("джоба рецензента не має id-token: write", () => {
  assert.ok(!AI_REVIEW.includes("id-token"));
});
