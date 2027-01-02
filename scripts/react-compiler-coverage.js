#!/usr/bin/env node
// Probe the production Expo Babel preset. A successful file transform alone can mean
// that only a small child was compiled and the screen itself was silently skipped.
process.env.NODE_ENV = 'production';
const { transformFileSync } = require('@babel/core');
const { getConfig } = require('expo/config');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const { exp } = getConfig(root);
if (exp.experiments?.reactCompiler !== true) throw new Error('Expo React Compiler is disabled');

const targets = {
  'screens/SessionsScreen': ['SessionsScreen'],
  'screens/sessions-screen/session-list': ['SessionList'],
  'components/sessions/SessionRow': ['SessionRow'],
  'chat/native/NativeChatScreen': ['NativeChatScreen'],
  'chat/native/transcript/Transcript': ['TranscriptRowFrame'],
  'chat/native/transcript/MessageRow': ['MessageRow', 'MessageRowBody', 'AgentMessage', 'UserMessage'],
};

for (const [file, names] of Object.entries(targets)) {
  const missing = new Set(names);
  const reasons = new Set();
  const logger = {
    logEvent(_filename, event) {
      if (event.kind === 'CompileSuccess') {
        if (event.memoSlots > 0) missing.delete(event.fnName);
        console.log(`${file} ${event.fnName} (${event.memoSlots} slots)`);
      } else if (event.kind === 'CompileError' || event.kind === 'CompileSkip') {
        const line = event.detail?.primaryLocation?.()?.start?.line ?? event.fnLoc?.start?.line;
        reasons.add(`${file}:${line} ${event.detail?.reason ?? event.reason} ${event.detail?.description ?? ''}`);
      }
    },
  };
  transformFileSync(path.join(root, 'src', file + '.tsx'), {
    envName: 'production',
    configFile: false,
    babelrc: false,
    caller: { name: 'metro', platform: 'android', engine: 'hermes', isDev: false, supportsReactCompiler: true },
    presets: [[require.resolve('babel-preset-expo'), { 'react-compiler': { logger } }]],
  });
  if (missing.size > 0) {
    console.error('No memoization for ' + [...missing].join(', '));
    process.exitCode = 1;
  }
  if (missing.size || process.argv.includes('--verbose')) {
    for (const reason of reasons) console.warn(reason);
  }
}
