import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { AGENT_LOGOS, ORIGIN_NOT_FOUND, PINNED, RUST_EMBEDDED_FILES, type PinnedComponent } from './pinned';
import { unknownEmbeddedFile } from './rust';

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
      const note = readFileSync(path.join(import.meta.dir, '../../third-party/agent-logos', component.files[0]), 'utf8');
      expect(note.split('\n')[0]).toEndWith(file);
      expect(note.includes('\nOrigin:\nNot found.')).toBe(component.licence === ORIGIN_NOT_FOUND);
    }
  }
  expect(logos).toBeGreaterThan(0);
});
