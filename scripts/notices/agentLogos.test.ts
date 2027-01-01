/// <reference types="node" />
/** Run with `bun test scripts/notices`. */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { AGENT_LOGOS, ORIGIN_NOT_FOUND, PINNED, RUST_EMBEDDED_FILES, type PinnedComponent } from './pinned';
import { unknownEmbeddedFile } from './rust';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => {
  toBe(expected: unknown): void;
  toContain(expected: string): void;
  toEndWith(expected: string): void;
  toBeGreaterThan(expected: number): void;
};

const NOTES = fileURLToPath(new URL('../../third-party/agent-logos', import.meta.url));

test('a new agent logo without an origin is named, with the place to add it', () => {
  const message = unknownEmbeddedFile(`${AGENT_LOGOS}/new-agent.svg`);
  expect(message).toContain('packages/core-ui/assets/new-agent.svg');
  expect(message).toContain('third-party/agent-logos/new-agent.txt');
  expect(message).toContain('scripts/notices/pinned.ts');
});

test("every agent logo's note is about that file and says when its origin is unknown", () => {
  let logos = 0;
  for (const [file, { components }] of Object.entries(RUST_EMBEDDED_FILES)) {
    for (const id of components) {
      const component: PinnedComponent = PINNED[id];
      if (component.dir !== 'agent-logos') continue;
      logos += 1;
      const note = readFileSync(path.join(NOTES, component.files[0]), 'utf8');
      expect(note.split('\n')[0]).toEndWith(file);
      expect(note.includes('\nOrigin:\nNot found.')).toBe(component.licence === ORIGIN_NOT_FOUND);
    }
  }
  expect(logos).toBeGreaterThan(0);
});
