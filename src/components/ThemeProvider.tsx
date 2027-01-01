'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { authClient } from '@/lib/client/authClient';
import { resolveTheme, themeToCssVars } from '@/src/config/theme';
import { networkClient } from '@/src/engine/NetworkClient';
import { sessionStore } from '@/src/store/sessionStore';

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const session = useSyncExternalStore(
    sessionStore.subscribe,
    sessionStore.getSnapshot,
    sessionStore.getServerSnapshot,
  );

  const themeId = session.config.themeId;
  const playerColorHex =
    session.config.roster.find((r) => r.type === 'human')?.colorHex ??
    session.config.roster[0]?.colorHex ??
    '#FACC15';

  useEffect(() => {
    sessionStore.hydrate();
    networkClient.hydrate();
    void authClient.refresh();
  }, []);

  useEffect(() => {
    const theme = resolveTheme(themeId);
    const vars = themeToCssVars(theme, playerColorHex);
    const root = document.documentElement;
    for (const [key, value] of Object.entries(vars)) {
      root.style.setProperty(key, value);
    }
    root.dataset.theme = theme.id;
  }, [themeId, playerColorHex]);

  return <>{children}</>;
}
