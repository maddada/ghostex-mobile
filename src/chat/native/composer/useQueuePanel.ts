import { useCallback, useEffect, useState } from 'react';

/** The list floats over the chat. Opening it leaves the keyboard and its animated lift alone. */
export function useQueuePanel(chat: string, wanted: boolean) {
  const [opened, setOpened] = useState<string | null>(null);
  const close = useCallback(() => setOpened(null), []);
  const toggle = useCallback(() => setOpened((current) => current === chat ? null : chat), [chat]);
  useEffect(() => {
    if (!wanted || opened !== chat) close();
  }, [chat, close, opened, wanted]);
  return { open: wanted && opened === chat, toggle, close };
}
