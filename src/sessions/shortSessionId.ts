/** Only the ID issued by Ghostex, never a provider ID, alias or partial global reference. */
export function shortSessionId(sessionId: string, enabled: boolean, mask: (text: string) => string) {
  if (!enabled || !/^G[0-9][a-z0-9]{3}$/.test(sessionId)) return null;
  // Splitting first would let a protected value through the accessibility label.
  const text = mask(sessionId);
  return { text, spoken: text === sessionId ? text.split('').join(' ') : text };
}

/** Match one whole search word. A copied message reference identifies its chat, not a jump. */
export function sessionIdWord(word: string): string | null {
  const match = /^(G[0-9][a-z0-9]{3})(?:\.M([0-9]{1,9}))?$/i.exec(word);
  if (!match?.[1] || (match[2] !== undefined && Number(match[2]) === 0)) return null;
  return 'G' + match[1].slice(1).toLowerCase();
}
