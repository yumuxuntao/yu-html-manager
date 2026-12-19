import React, { Suspense, lazy, useEffect } from 'react';
import { useAppController } from './core/useAppController';

const ZenThemeShell = lazy(() =>
  import('./themes/zen').then((m) => ({ default: m.ZenThemeShell }))
);
const GlassThemeShell = lazy(() =>
  import('./themes/glass').then((m) => ({ default: m.GlassThemeShell }))
);
const BentoThemeShell = lazy(() =>
  import('./themes/bento').then((m) => ({ default: m.BentoThemeShell }))
);
const IntentSimulatorModal = lazy(() =>
  import('./shared/IntentSimulatorModal').then((m) => ({ default: m.IntentSimulatorModal }))
);
const BackupModal = lazy(() =>
  import('./shared/BackupModal').then((m) => ({ default: m.BackupModal }))
);
const SettingsAndGuideModal = lazy(() =>
  import('./shared/SettingsAndGuideModal').then((m) => ({ default: m.SettingsAndGuideModal }))
);

const ShellFallback: React.FC = () => (
  <div
    className="flex min-h-dvh w-full items-center justify-center text-xs"
    style={{ backgroundColor: 'var(--hv-bg)', color: 'var(--hv-text-muted)' }}
  >
    正在加载…
  </div>
);

export const App: React.FC = () => {
  const controller = useAppController();
  const { scheme, colorMode } = controller.state.settings;

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-scheme', scheme);
    root.setAttribute('data-color-mode', colorMode);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', colorMode === 'dark' ? '#0e0e10' : '#ffffff');
    }
  }, [scheme, colorMode]);

  return (
    <div
      data-scheme={scheme}
      data-color-mode={colorMode}
      className="min-h-dvh w-full"
    >
      <Suspense fallback={<ShellFallback />}>
        {scheme === 'zen' && <ZenThemeShell controller={controller} />}
        {scheme === 'glass' && <GlassThemeShell controller={controller} />}
        {scheme === 'bento' && <BentoThemeShell controller={controller} />}
      </Suspense>

      <Suspense fallback={null}>
        {controller.state.simulatorOpen && <IntentSimulatorModal controller={controller} />}
        {controller.state.backupModalOpen && <BackupModal controller={controller} />}
        {controller.state.guideModalOpen && <SettingsAndGuideModal controller={controller} />}
      </Suspense>
    </div>
  );
};

export default App;
