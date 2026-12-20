import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { FileUp, Loader2 } from 'lucide-react';
import { getUrlHostname } from './core/html';
import { useAppController } from './core/useAppController';
import { BACK_PRIORITY, installAndroidBackBridge, useBackHandler } from './shared/useBackHandler';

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
  const [draggingFile, setDraggingFile] = useState(false);
  const dragCounterRef = useRef(0);

  useEffect(() => installAndroidBackBridge(), []);

  useBackHandler(
    Boolean(controller.state.importingUrl),
    () => {
      void controller.actions.cancelUrlImport();
    },
    BACK_PRIORITY.BLOCKING
  );
  useBackHandler(
    controller.state.simulatorOpen,
    () => controller.actions.setSimulatorOpen(false),
    BACK_PRIORITY.MODAL
  );
  useBackHandler(
    controller.state.backupModalOpen,
    () => controller.actions.setBackupModalOpen(false),
    BACK_PRIORITY.MODAL
  );
  useBackHandler(
    controller.state.guideModalOpen,
    () => controller.actions.setGuideModalOpen(false),
    BACK_PRIORITY.MODAL
  );

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-scheme', scheme);
    root.setAttribute('data-color-mode', colorMode);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', colorMode === 'dark' ? '#0e0e10' : '#ffffff');
    }
  }, [scheme, colorMode]);

  useEffect(() => {
    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files');

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragCounterRef.current += 1;
      setDraggingFile(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
    };
    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
      if (dragCounterRef.current === 0) setDraggingFile(false);
    };
    const onDrop = (e: DragEvent) => {
      dragCounterRef.current = 0;
      setDraggingFile(false);
      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;
      e.preventDefault();
      void controller.actions.importLocalFiles(files);
    };

    const resetDrag = () => {
      dragCounterRef.current = 0;
      setDraggingFile(false);
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('dragend', resetDrag);
    window.addEventListener('blur', resetDrag);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('dragend', resetDrag);
      window.removeEventListener('blur', resetDrag);
    };
  }, [controller.actions]);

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

      {controller.state.importingUrl && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/45 p-6">
          <div
            className="flex w-full max-w-xs flex-col items-center gap-3 rounded-2xl border px-6 py-6 text-center shadow-2xl"
            style={{
              backgroundColor: 'var(--hv-surface)',
              borderColor: 'var(--hv-border)',
              color: 'var(--hv-text)',
            }}
          >
            <Loader2 className="h-7 w-7 animate-spin opacity-80" />
            <div className="text-[15.5px] font-semibold">正在导入分享链接…</div>
            <div
              className="max-w-full truncate text-[13px]"
              style={{ color: 'var(--hv-text-muted)' }}
            >
              {getUrlHostname(controller.state.importingUrl)}
            </div>
            <button
              type="button"
              onClick={() => void controller.actions.cancelUrlImport()}
              className="mt-1 inline-flex h-10 items-center justify-center rounded-xl border px-5 text-[14px] font-medium active:opacity-80"
              style={{ borderColor: 'var(--hv-border)', color: 'var(--hv-text-muted)' }}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {draggingFile && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/35 p-6"
          onDragOver={(e) => {
            e.preventDefault();
          }}
        >
          <div
            className="pointer-events-none flex flex-col items-center gap-2 rounded-2xl border border-dashed px-10 py-8 text-center shadow-2xl"
            style={{
              backgroundColor: 'var(--hv-surface)',
              borderColor: 'var(--hv-border)',
              color: 'var(--hv-text)',
            }}
          >
            <FileUp className="h-7 w-7 opacity-70" />
            <div className="text-sm font-semibold">松开即可保存并打开 HTML</div>
            <div className="text-xs" style={{ color: 'var(--hv-text-muted)' }}>
              支持 .html / .htm / .mhtml / .svg（自动识别编码）
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
