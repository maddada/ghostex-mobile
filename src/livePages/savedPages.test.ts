import { savedPageHtml } from './savedPages';

// The globals `bun test` gives a test file, typed here for `bunx tsc --noEmit` (the repo has no test types).
type Matchers = { toEqual(expected: unknown): void; toHaveLength(length: number): void; toBeLessThan(other: number): void };
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => Matchers;

const page = {
  origin: 'http://127.0.0.1:40123',
  html:
    '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    '<!--gx-builtin--><meta http-equiv="Content-Security-Policy" content="x"><script>kit()</script><script>state("\\u003cscript>")</script><!--/gx-builtin-->' +
    '<script>own()</script></head><body onload="own()"><!--gx-builtin--><script>own()</script><!--/gx-builtin--></body></html>',
};

/** Nobody sees it on the screen when a page's own code runs before the page is opened for real. */
test('a kept page is drawn with the scripts of the page kit alone', () => {
  const html = savedPageHtml(page, 'dark', 'n1');
  const withNonce = [...html.matchAll(/<script nonce="n1">([^<]*)/gu)].map((match) => match[1]);
  expect(withNonce.slice(1)).toEqual(['kit()', 'state("\\u003cscript>")']);
  expect(html.match(/<script>own\(\)/gu)).toHaveLength(2);

  // The policy stands before every script, and lets in nothing but those.
  const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/u.exec(html);
  expect(policy!.index).toBeLessThan(html.indexOf('<script'));
  const rules = Object.fromEntries(policy![1].split('; ').map((rule) => [rule.split(' ')[0], rule.split(' ').slice(1)]));
  expect(rules['script-src']).toEqual(["'nonce-n1'"]);
  expect(rules['default-src']).toEqual(["'none'"]);
  expect(rules['img-src']).toEqual(['data:', 'blob:', 'http://127.0.0.1:40123/visual/']);
});
