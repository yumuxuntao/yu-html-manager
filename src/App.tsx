import React, { useEffect } from 'react';
import { useAppController } from './core/useAppController';
import { ZenThemeShell } from './themes/zen';
import { GlassThemeShell } from './themes/glass';
import { BentoThemeShell } from './themes/bento';
import {
  BackupModal,
  IntentSimulatorModal,
  SettingsAndGuideModal,
} from './shared';

export const App: React.FC = () => {
  const controller = useAppController();
  const { scheme, colorMode } = controller.state.settings;

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-scheme', scheme);
    root.setAttribute('data-color-mode', colorMode);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', colorMode === 'dark' ? '#141413' : '#f7f5f0');
    }
  }, [scheme, colorMode]);

  return (
    <div
      data-scheme={scheme}
      data-color-mode={colorMode}
      className="min-h-dvh w-full"
    >
      {scheme === 'zen' && <ZenThemeShell controller={controller} />}
      {scheme === 'glass' && <GlassThemeShell controller={controller} />}
      {scheme === 'bento' && <BentoThemeShell controller={controller} />}

      <IntentSimulatorModal controller={controller} />
      <BackupModal controller={controller} />
      <SettingsAndGuideModal controller={controller} />
    </div>
  );
};

export default App;
