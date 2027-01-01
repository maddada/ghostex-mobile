/**
 * Around the chat screen: an error while it is made ready behind the list (`preparedChats.ts`) leaves the list alone.
 * The screen is then built with the tap, as one that was not made ready. An error in the opened screen is not caught.
 *
 * CDXC:SessionChat 2027-01-01 WHY: what throws in a screen nobody opened would empty the whole app, half a second after
 * the list came up. That is how the first try ended: a prepared screen may not set its options ("placeholder screen").
 */

import { useIsFocused } from '@react-navigation/native';
import { useLayoutEffect, useRef, type ReactNode } from 'react';

import ErrorBoundary from '../../components/common/ErrorBoundary';

function BuildAgain({ retry }: { retry: () => void }): null {
  useLayoutEffect(retry, [retry]);
  return null;
}

export default function PreparedBoundary({ children }: { children: ReactNode }) {
  const isFocused = useIsFocused();
  const failedAhead = useRef<unknown>(null);
  return (
    <ErrorBoundary
      name="terminal:prepared"
      renderFallback={({ error, retry }) => {
        if (!isFocused) {
          failedAhead.current = error;
          return null;
        }
        if (failedAhead.current !== error) throw error;
        return <BuildAgain retry={retry} />;
      }}
    >
      {children}
    </ErrorBoundary>
  );
}
