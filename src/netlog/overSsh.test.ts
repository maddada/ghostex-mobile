import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Batch, SentRecord } from './netlogStore';
import { appendCommand } from './overSsh';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toEqual(expected: unknown): void };

/** The real script in the real `sh`, in a home of its own: a record it loses or doubles shows nowhere else. */
function computer() {
  const home = mkdtempSync(join(tmpdir(), 'ghostex-net-test-'));
  const folder = join(home, '.local/share/ghostex-net-test');
  const file = join(folder, 'run-1.jsonl');
  return {
    folder,
    file,
    append(batch: Batch, input?: string) {
      const append = appendCommand('phone', batch)!;
      const env = { ...process.env, HOME: home };
      const ran = spawnSync('sh', ['-c', append.command], { env, input: input ?? append.input, encoding: 'utf8' });
      return { ...append, exitCode: ran.status, said: ran.stdout };
    },
    seqs(): number[] {
      const lines = readFileSync(file, 'utf8').split('\n');
      return lines.flatMap((line) => {
        try {
          return (JSON.parse(line) as { records: SentRecord[] }).records.map((record) => record.seq);
        } catch {
          return [];
        }
      });
    },
  };
}

function batch(from: number, to: number): Batch {
  const records = Array.from({ length: to - from + 1 }, (_, index) => ({
    seq: from + index,
    kind: 'event' as const,
    name: "ssh.auth's $HOME `é`",
    span: null,
    parent: null,
    at: 1,
    mono: 1,
    here: true,
  }));
  return { run: { id: 'run-1' }, records, upTo: to };
}

test('a piece sent again is stored once, for the owner only', () => {
  const there = computer();
  for (const piece of [batch(1, 2), batch(1, 2), batch(3, 4)]) {
    const ran = there.append(piece);
    expect(ran.exitCode).toEqual(0);
    expect(ran.said.includes(ran.piece)).toEqual(true);
    expect(ran.command.includes('ssh.auth')).toEqual(false);
  }
  expect(there.seqs()).toEqual([1, 2, 3, 4]);
  expect(statSync(there.folder).mode & 0o777).toEqual(0o700);
  expect(statSync(there.file).mode & 0o777).toEqual(0o600);
});

test('a piece that arrived in part is not kept, and one cut short on disk is taken again', () => {
  const there = computer();
  const whole = there.append(batch(1, 2));
  expect(there.append(batch(3, 4), whole.input.slice(0, 40)).exitCode).toEqual(77);
  // As when the computer went away in the middle of writing.
  appendFileSync(there.file, '\n{"v":1,"records":[{"seq":3},{"se');
  expect(there.append(batch(3, 4)).exitCode).toEqual(0);
  expect(there.seqs()).toEqual([1, 2, 3, 4]);
  expect(readdirSync(there.folder)).toEqual(['run-1.jsonl']);
});

test('a run that is not named by this app never reaches a command line', () => {
  expect(appendCommand('phone', { ...batch(1, 1), run: { id: 'a; id' } })).toEqual(null);
});
