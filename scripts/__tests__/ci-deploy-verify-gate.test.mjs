// scripts/__tests__/ci-deploy-verify-gate.test.mjs
//
// Shape-regression tests для автодеплою бекенду: джоба `deploy-api` у
// `.github/workflows/ci.yml` викликає `.github/workflows/deploy-api.yml`.
//
// Що тут стережеться і чому (ADR-0102):
//
//   1. Деплой стоїть ПІСЛЯ обовʼязкових джоб і лише на push у main.
//      Міграції БД їдуть в ENTRYPOINT образу, тож деплой без гейта
//      застосовував би неперевірену схему на живій базі.
//   2. `deploy-api.yml` не має власного `on: push` - інакше він обійшов би
//      гейт так само, як старий ghcr-воркфлоу, що деплоїв паралельно з CI.
//   3. Крок перевірки читає статус деплою по uuid і звіряє КОМІТ. Coolify
//      відповідає 2xx на «прийнято», а потім може тихо відкотитись
//      (2026-09-14) або зібрати вже задеплоєний коміт.
//   4. fail-closed і без `continue-on-error` - саме він колись зробив
//      пʼятиденний простій невидимим.
//   5. Коміт прибито через `git_commit_sha` і повернуто `HEAD` після деплою,
//      а прогони `main` не витісняють один одного. Доти при частих мержах
//      кожен прогін або скасовувався, або пропускав деплой, бо `main` уже
//      пішов далі, і бекенд не доїжджав зовсім (2026-12-14).
//   6. Швидкий відкат `rollback-api.yml`: лише вручну чи з rollback.yml,
//      звіряє коміт і `/health`, повертає `HEAD`, а deploy-api не викочує
//      зміну, яку зараз відкочують (2026-12-15).
//
// Парсер навмисно рядковий і без залежностей - той самий компроміс, що й
// у ci-bundle-budget-gates.test.mjs поруч.
//
// Run with:  node --test scripts/__tests__/ci-deploy-verify-gate.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WORKFLOWS = resolve(__dirname, "..", "..", ".github", "workflows");
const DEPLOY = readFileSync(resolve(WORKFLOWS, "deploy-api.yml"), "utf-8");
const CI = readFileSync(resolve(WORKFLOWS, "ci.yml"), "utf-8");
const ROLLBACK_API = readFileSync(
  resolve(WORKFLOWS, "rollback-api.yml"),
  "utf-8",
);
const ROLLBACK = readFileSync(resolve(WORKFLOWS, "rollback.yml"), "utf-8");

/** @see ci-bundle-budget-gates.test.mjs - той самий 2-space канон. */
function extractSteps(workflow) {
  const steps = [];
  let current = null;
  for (const line of workflow.split("\n")) {
    if (/^ {6}- (name|uses):/.test(line)) {
      if (current !== null) steps.push(current);
      current = line;
    } else if (current !== null) {
      current += "\n" + line;
    }
  }
  if (current !== null) steps.push(current);
  return steps;
}

/** Блок джоби верхнього рівня (`  <id>:`) до наступної джоби. */
function extractJob(workflow, id) {
  const lines = workflow.split("\n");
  const start = lines.findIndex((l) => l === `  ${id}:`);
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^ {2}[a-z0-9_-]+:\s*$/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
}

const STEPS = extractSteps(DEPLOY);
const triggerIndex = STEPS.findIndex((s) => /- name: Trigger Coolify/.test(s));
const verifyIndex = STEPS.findIndex((s) =>
  /- name: Verify Coolify actually deployed/.test(s),
);

test("ci.yml: деплой після обовʼязкових джоб і лише на push у main", () => {
  const job = extractJob(CI, "deploy-api");
  assert.ok(job, "джоба `deploy-api` зникла з ci.yml - автодеплою немає");
  assert.match(job, /uses: \.\/\.github\/workflows\/deploy-api\.yml/);
  for (const need of [
    "check",
    "critical-flow",
    "migration-lint",
    "migration-down-drill",
  ]) {
    assert.match(
      job,
      new RegExp(`needs:[^\\n]*\\b${need}\\b`),
      `деплой мусить чекати на \`${need}\``,
    );
  }
  assert.match(job, /github\.event_name == 'push'/);
  assert.match(job, /github\.ref == 'refs\/heads\/main'/);
});

test("deploy-api.yml не тригериться сам на push", () => {
  const on = DEPLOY.split("\njobs:")[0];
  assert.doesNotMatch(
    on,
    /^\s+push:/m,
    "власний `on: push` обходить гейт CI - саме так старий воркфлоу деплоїв паралельно з тестами",
  );
  assert.match(on, /workflow_call:/);
});

test("без секретів джоба пропускається, а не падає", () => {
  const gate = STEPS.find((s) => /- name: Секрети на місці/.test(s));
  assert.ok(gate, "крок перевірки секретів зник");
  assert.match(gate, /ready=false/);
  assert.doesNotMatch(gate, /exit 1/);
});

test("happy path: крок перевірки існує і стоїть після тригера", () => {
  assert.notEqual(triggerIndex, -1, "крок «Trigger Coolify deploy» зник");
  assert.notEqual(verifyIndex, -1, "крок перевірки результату деплою зник");
  assert.ok(
    verifyIndex > triggerIndex,
    "перевірка мусить стояти після тригера",
  );
});

test("тригер зберігає deployment_uuid - інакше перевіряти нічим", () => {
  const trigger = STEPS[triggerIndex];
  assert.match(trigger, /deployment_uuid/);
  assert.match(trigger, /coolify-deployment-uuid/);
  assert.match(trigger, /-X POST/, "ендпоінт deploy приймає лише POST");
});

test("перевірка звіряє статус і КОМІТ, а не код відповіді", () => {
  const verify = STEPS[verifyIndex];
  assert.match(verify, /api\/v1\/deployments\/applications\//);
  assert.match(verify, /\.status/);
  assert.match(verify, /\.commit/);
  assert.match(verify, /DEPLOY_SHA/);
  assert.match(verify, /HEALTH_URL/);
});

test("edge case: fail-closed - і поганий статус, і чужий коміт валять джобу", () => {
  const verify = STEPS[verifyIndex];
  const exits = verify.match(/exit 1/g) ?? [];
  assert.ok(
    exits.length >= 3,
    `очікувалось >= 3 fail-closed виходи, є ${exits.length}`,
  );
  assert.match(verify, /::error::/);
});

test("edge case: continue-on-error у кроках деплою заборонений", () => {
  const settingRe = /^\s*continue-on-error\s*:/;
  for (const idx of [triggerIndex, verifyIndex]) {
    const offending = STEPS[idx]
      .split("\n")
      .filter((line) => !/^\s*#/.test(line) && settingRe.test(line));
    assert.deepEqual(offending, []);
  }
});

test("jq-вираз перевірки справді знаходить свій деплой серед історії", () => {
  const verify = STEPS[verifyIndex];
  const m = verify.match(/jq -r --arg u "\$UUID" '([^']*\.commit[^']*)'/);
  assert.ok(m?.[1], "не знайдено jq-вираз коміту - тест втратив предмет");
  const history = JSON.stringify({
    deployments: [
      { deployment_uuid: "new", status: "finished", commit: "aaa" },
      { deployment_uuid: "old", status: "finished", commit: "bbb" },
    ],
  });
  const out = spawnSync("jq", ["-r", "--arg", "u", "old", m[1]], {
    input: history,
    encoding: "utf-8",
  });
  assert.equal(
    out.error,
    undefined,
    "потрібен `jq` - ним розбирає відповідь і сам крок деплою",
  );
  assert.equal(out.stdout.trim(), "bbb");
});

const pinIndex = STEPS.findIndex((s) =>
  /- name: Прибити коміт у Coolify/.test(s),
);
const unpinIndex = STEPS.findIndex((s) =>
  /- name: Повернути HEAD у Coolify/.test(s),
);

test("коміт прибивається до тригера і повертається після перевірки", () => {
  assert.notEqual(
    pinIndex,
    -1,
    "крок прибиття коміту зник - Coolify збере голову main",
  );
  assert.notEqual(
    unpinIndex,
    -1,
    "крок повернення HEAD зник - ручні деплої збиратимуть старий коміт",
  );
  assert.ok(pinIndex < triggerIndex, "коміт прибивають ДО тригера");
  assert.ok(unpinIndex > verifyIndex, "HEAD повертають після перевірки");
  assert.match(STEPS[pinIndex], /-X PATCH/);
  assert.match(STEPS[pinIndex], /git_commit_sha/);
  assert.match(STEPS[pinIndex], /DEPLOY_SHA/);
  assert.match(
    STEPS[pinIndex],
    /exit 1/,
    "без прибитого коміту деплой не замовляється",
  );
  assert.match(STEPS[unpinIndex], /"git_commit_sha":"HEAD"/);
  assert.match(
    STEPS[unpinIndex],
    /if: always\(\)/,
    "HEAD повертають і після падіння деплою",
  );
});

test("рух main не пропускає деплой, а старіший за прод коміт - пропускає", () => {
  const plan = STEPS.find((s) => /- name: Чи є що викочувати/.test(s));
  assert.ok(plan, "крок плану зник");
  assert.doesNotMatch(
    plan,
    /ls-remote/,
    "пропуск через новішу голову main морить деплой голодом при частих мержах",
  );
  assert.match(plan, /merge-base --is-ancestor "\$DEPLOY_SHA" "\$PROD_SHA"/);
  assert.match(plan, /merge-base --is-ancestor "\$TARGET_SHA" origin\/main/);
});

test("ci.yml: прогони main мають групу на коміт і не скасовуються", () => {
  const block = CI.split("\nconcurrency:\n")[1]?.split("\n\n")[0] ?? "";
  assert.match(block, /group: ci-\$\{\{ github\.ref \}\}.*github\.sha/);
  assert.match(
    block,
    /github\.ref == 'refs\/heads\/main' && format\('-\{0\}', github\.sha\) \|\| ''/,
    "суфікс коміту лише для main: на PR-гілках спільна група, інакше старі прогони не скасовуються",
  );
  assert.match(
    block,
    /cancel-in-progress: \$\{\{ github\.ref != 'refs\/heads\/main' \}\}/,
  );
});

test("викочується найновіший зелений коміт main, гейт той самий, що в needs", () => {
  const plan = STEPS.find((s) => /- name: Чи є що викочувати/.test(s));
  assert.match(
    plan,
    /git rev-list --first-parent --max-count=\d+ origin\/main/,
  );
  assert.match(
    plan,
    /git fetch [^\n]*\+refs\/heads\/main:refs\/remotes\/origin\/main/,
    "checkout прибиває origin/main до коміту прогону: без окремого fetch новіший коміт не видно",
  );
  assert.ok(
    plan.indexOf("refs/remotes/origin/main") < plan.indexOf("git rev-list"),
    "fetch голови main має стояти до обходу",
  );
  assert.match(plan, /check-runs/);
  assert.match(plan, /conclusion == "success"/);
  assert.match(
    plan,
    /group_by\(\.check_suite\.id\)/,
    "успіхи з різних прогонів одного коміту не мають складатись",
  );
  assert.match(plan, /DEPLOY_SHA=\$DEPLOY_SHA" >> "\$GITHUB_ENV"/);
  assert.match(
    plan,
    /merge-base --is-ancestor "\$TARGET_SHA" "\$SHA"/,
    "обраний коміт мусить містити коміт прогону",
  );
  // Кожна джоба з needs: у ci.yml має бути серед обовʼязкових чеків плану,
  // інакше новіший коміт з червоною джобою поїде в прод.
  const job = CI.split("\n  deploy-api:\n")[1].split("\n\n")[0];
  const needs = job
    .match(/needs: \[([^\]]+)\]/)[1]
    .split(",")
    .map((n) => n.trim());
  for (const id of needs) {
    const body = (CI.split(`\n  ${id}:\n`)[1] ?? "").split(
      /\n {2}[a-z0-9_-]+:\n/,
    )[0];
    const checkName = body.match(/^ {4}name: "?([^"\n]+?)"?$/m)?.[1] ?? id;
    assert.ok(
      plan.includes(`"${checkName}"`),
      `чек "${checkName}" (джоба ${id}) не перевіряється при виборі коміту`,
    );
  }
  assert.match(
    job,
    /checks: read/,
    "reusable workflow не отримає checks: read без виклику",
  );
  assert.match(DEPLOY.split("\njobs:")[0], /checks: read/);
});

test("rollback-api.yml: лише вручну, з main, своя черга", () => {
  const on = ROLLBACK_API.split("\non:\n")[1].split("\n\n")[0];
  assert.match(on, /workflow_dispatch:/);
  assert.doesNotMatch(on, /\n {2}(push|pull_request|workflow_run):/);
  assert.match(ROLLBACK_API, /if: github\.ref == 'refs\/heads\/main'/);
  assert.match(
    ROLLBACK_API,
    /group: rollback-api\n {2}cancel-in-progress: false/,
    "у спільній групі deploy-api новіший деплой тихо витіснив би відкат",
  );
});

test("rollback-api.yml: звіряє коміт і /health, повертає HEAD", () => {
  const steps = extractSteps(ROLLBACK_API);
  const order = steps.find((s) => /- name: Замовити відкат/.test(s));
  const verify = steps.find((s) =>
    /- name: Перевірити, що прод відкотився/.test(s),
  );
  const unpin = steps.find((s) => /- name: Повернути HEAD у Coolify/.test(s));
  assert.ok(order && verify && unpin, "крок відкату, перевірки чи HEAD зник");
  assert.match(order, /\/applications\/\$APP_UUID\/rollback/);
  assert.match(order, /git_commit_sha/, "запасний шлях через прибитий коміт");
  assert.match(verify, /\.commit/);
  assert.match(verify, /HEALTH_URL/);
  assert.doesNotMatch(ROLLBACK_API, /continue-on-error/);
  assert.match(
    unpin,
    /if: always\(\) && steps\.order\.outputs\.pinned == 'true'/,
  );
  assert.match(unpin, /"git_commit_sha":"HEAD"/);
});

test("rollback.yml запускає швидкий відкат бекенду, deploy-api його не перебиває", () => {
  assert.match(ROLLBACK, /actions\/workflows\/rollback-api\.yml\/dispatches/);
  assert.match(ROLLBACK, /inputs\[bad_sha\]/);
  assert.match(ROLLBACK, /actions: write/);
  const plan = STEPS.find((s) => /- name: Чи є що викочувати/.test(s));
  assert.match(
    plan,
    /labels=rolled-back/,
    "деплой поверне в прод зміну, яку відкотили",
  );
  assert.doesNotMatch(
    plan,
    /state=open/,
    "тримання не може залежати від відкритого revert-PR: його може не бути (конфлікт, ручний відкат)",
  );
  assert.match(
    plan,
    /\^revert\.\*\\\(#\$\{N\}\\\)/,
    "revert у main знімає тримання",
  );
  for (const perm of [/issues: read/, /pull-requests: read/]) {
    assert.match(DEPLOY.split("\njobs:")[0], perm);
    const job = CI.split("\n  deploy-api:\n")[1].split("\n\n")[0];
    assert.match(job, perm);
  }
  const label = extractSteps(ROLLBACK_API).find((s) =>
    /- name: Позначити відкочені PR/.test(s),
  );
  assert.ok(label, "без мітки rolled-back відкат не тримається");
  assert.match(label, /if: steps\.order\.outcome == 'success'/);
  assert.match(label, /labels\[\]=rolled-back/);
  assert.match(ROLLBACK_API.split("\njobs:")[0], /issues: write/);
});
