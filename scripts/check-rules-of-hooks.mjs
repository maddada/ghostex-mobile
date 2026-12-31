#!/usr/bin/env node
/**
 * Runs oxlint's `react/rules-of-hooks` rule (and only that rule) across `src/`.
 *
 * Keeps `package.json` and `bun.lock` untouched so OTA runtime version hashes stay unchanged
 * (`scripts/ota-runtime-version.js` hashes both as native inputs): set `OXLINT_BIN` to a local
 * binary, or let this script invoke pinned `bunx oxlint@1.100.0`.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OXLINT_VERSION = '1.100.0';

/** Pre-existing non-hook helpers/methods whose names start with "use". */
const NON_HOOK_ALLOWLIST = [
  ['src/mediaGen/ModelSheet.tsx', 'React Hook "useModel"'],
  ['src/contract/folderProblem.ts', 'React Hook "useLabelPath"'],
  ['src/machines/easyConnectLinkKeyState.ts', 'React Hook "useTailcatMachineClientKey"'],
  ['src/remote/earlyConnect.ts', 'React Hook "useTailcatMachineClientKey"'],
  ['src/screens/settings/agentsHub/SkillView.tsx', 'React Hook "useThisSkill"'],
  ['src/chat/native/cards/CoordinatorIntro.tsx', 'React Hook "useExample"'],
  ['src/usage/UsageView.tsx', 'React Hook "useResetTitle"'],
];

const oxlintBin = process.env.OXLINT_BIN;
const cmd = oxlintBin && oxlintBin.length > 0 ? oxlintBin : 'bunx';
const args =
  oxlintBin && oxlintBin.length > 0
    ? ['--react-plugin', '-A', 'all', '-D', 'react/rules-of-hooks', '--format', 'json', 'src']
    : [`oxlint@${OXLINT_VERSION}`, '--react-plugin', '-A', 'all', '-D', 'react/rules-of-hooks', '--format', 'json', 'src'];

const run = spawnSync(cmd, args, {
  cwd: APP_ROOT,
  encoding: 'utf8',
  maxBuffer: 16 * 1024 * 1024,
});
if (run.error) {
  console.error(`rules-of-hooks check failed to start (${cmd}): ${run.error.message}`);
  process.exit(2);
}

let parsed;
try {
  parsed = JSON.parse(run.stdout);
} catch {
  process.stderr.write(run.stderr || run.stdout || 'oxlint produced no JSON output\n');
  process.exit(run.status || 2);
}

const errors = (parsed.diagnostics ?? []).filter((diag) => {
  const filename = diag.filename ?? '';
  const message = diag.message ?? '';
  return !NON_HOOK_ALLOWLIST.some(([file, prefix]) => filename === file && message.startsWith(prefix));
});

for (const diag of errors) {
  const span = diag.labels?.[0]?.span;
  const loc = span?.line ? `:${span.line}:${span.column ?? 1}` : '';
  console.error(`${diag.filename}${loc}: ${diag.message}`);
}

if (errors.length > 0) {
  console.error(`rules-of-hooks: ${errors.length} error(s)`);
  process.exit(1);
}

console.log('rules-of-hooks: 0 errors');
