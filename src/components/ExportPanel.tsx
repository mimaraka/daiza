// エクスポート操作パネル。
//
// 解析結果を成果物として書き出す入口だけを置く。設定項目は形式ごとに増えていくため
// 右列には並べず、「エクスポート」（SVG / .ai / .psd：加工・入稿用）と
// 「モックアップ画像の書き出し」（広告用の透過 PNG）の 2 つのボタンから、それぞれの
// 設定ダイアログを開く形にする。
//
// 設定はパネルが保持し、ダイアログを閉じても次に開いたときに引き継ぐ。生成・ダウンロードは
// 上位（App）へ委ね、完了（Promise の解決）を待ってダイアログを閉じる。

import { Download, Image } from 'lucide-react';
import { useCallback, useState } from 'react';

import { ExportDialog } from '@/components/ExportDialog';
import { MockupDialog } from '@/components/MockupDialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { MockupImage } from '@/export/mockup';
import {
  DEFAULT_EXPORT_SETTINGS,
  DEFAULT_MOCKUP_SETTINGS,
  type ExportSettings,
  type MockupSettings,
} from '@/export/settings';
import { useTranslation } from '@/locales';

export interface ExportPanelProps {
  /** 設定に従って SVG / .ai / .psd を書き出す。結果が無い場合は未指定で無効化される。 */
  onExport?: (settings: ExportSettings) => Promise<void>;
  /** 設定に従ってモックアップ PNG を書き出す。結果が無い場合は未指定で無効化される。 */
  onExportMockup?: (settings: MockupSettings) => Promise<void>;
  /** モックアップのプレビュー（長辺 maxEdge 以下に縮めた出力）を描く。結果が無い場合は未指定。 */
  onRenderMockupPreview?: (settings: MockupSettings, maxEdge: number) => Promise<MockupImage>;
  /** 台座がある（台座設計モード）か。台座に関わる設定の有効・無効を決める。 */
  hasBase: boolean;
}

type DialogKind = 'export' | 'mockup';

export function ExportPanel({
  onExport,
  onExportMockup,
  onRenderMockupPreview,
  hasBase,
}: ExportPanelProps) {
  const { t } = useTranslation();

  const [exportSettings, setExportSettings] = useState(DEFAULT_EXPORT_SETTINGS);
  const [mockupSettings, setMockupSettings] = useState(DEFAULT_MOCKUP_SETTINGS);
  const [openDialog, setOpenDialog] = useState<DialogKind | null>(null);
  // 大きな画像では PNG 化・PDF/PSD 生成に体感できる時間がかかる。生成中は操作を止め、
  // 二重実行を防ぐ。
  const [busy, setBusy] = useState(false);

  const updateExportSettings = useCallback(
    (patch: Partial<ExportSettings>) => setExportSettings((prev) => ({ ...prev, ...patch })),
    [],
  );
  const updateMockupSettings = useCallback(
    (patch: Partial<MockupSettings>) => setMockupSettings((prev) => ({ ...prev, ...patch })),
    [],
  );

  /** 生成を実行し、終わったらダイアログを閉じる（失敗は上位がエラー表示へ畳む）。 */
  const run = useCallback(async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
      setOpenDialog(null);
    } finally {
      setBusy(false);
    }
  }, []);

  const handleOpenChange = (kind: DialogKind) => (open: boolean) =>
    setOpenDialog(open ? kind : null);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('exportPanel.title')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Button
          type="button"
          className="w-full"
          disabled={!onExport}
          onClick={() => setOpenDialog('export')}
        >
          <Download />
          {t('exportPanel.openExport')}
        </Button>
        <Button
          type="button"
          variant="secondary"
          className="w-full"
          disabled={!onExportMockup}
          onClick={() => setOpenDialog('mockup')}
        >
          <Image />
          {t('exportPanel.openMockup')}
        </Button>
      </CardContent>

      <ExportDialog
        open={openDialog === 'export'}
        onOpenChange={handleOpenChange('export')}
        settings={exportSettings}
        onSettingsChange={updateExportSettings}
        hasBase={hasBase}
        busy={busy}
        {...(onExport ? { onSubmit: () => void run(() => onExport(exportSettings)) } : {})}
      />
      <MockupDialog
        open={openDialog === 'mockup'}
        onOpenChange={handleOpenChange('mockup')}
        settings={mockupSettings}
        onSettingsChange={updateMockupSettings}
        hasBase={hasBase}
        busy={busy}
        {...(onRenderMockupPreview ? { onRenderPreview: onRenderMockupPreview } : {})}
        {...(onExportMockup
          ? { onSubmit: () => void run(() => onExportMockup(mockupSettings)) }
          : {})}
      />
    </Card>
  );
}
