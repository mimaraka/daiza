// 書き出し（SVG / Illustrator / Photoshop）の設定ダイアログ。
//
// 3 形式は「同じ図形を別の形式へ書き出す」だけなので、含める内容（絵柄・白版・台座の分割）は
// 形式に依らない共通の設定にする（export/settings）。形式を切り替えても設定は保たれる。
// 状態は持たず（設定・開閉は上位の ExportPanel が持つ）、生成は onSubmit に委ねる。

import { Download, Loader2 } from 'lucide-react';
import { useMemo } from 'react';

import {
  CheckboxField,
  ChoiceCards,
  FieldSection,
  type ChoiceOption,
} from '@/components/exportFields';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { ExportFormat, ExportSettings } from '@/export/settings';
import { useTranslation } from '@/locales';

export interface ExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: ExportSettings;
  onSettingsChange: (patch: Partial<ExportSettings>) => void;
  /** 台座がある（台座設計モード）か。無ければ「台座を別ファイル」は意味を持たないので無効化する。 */
  hasBase: boolean;
  /** 書き出しを実行する。解析結果が無い場合は未指定で無効化される。 */
  onSubmit?: () => void;
  /** 生成中。大きな画像では時間がかかるため、その間は操作を止める。 */
  busy: boolean;
}

export function ExportDialog({
  open,
  onOpenChange,
  settings,
  onSettingsChange,
  hasBase,
  onSubmit,
  busy,
}: ExportDialogProps) {
  const { t } = useTranslation();

  const formatOptions = useMemo<readonly ChoiceOption<ExportFormat>[]>(
    () => [
      {
        value: 'ai',
        label: t('exportDialog.formatAi'),
        description: t('exportDialog.formatAiDescription'),
      },
      {
        value: 'psd',
        label: t('exportDialog.formatPsd'),
        description: t('exportDialog.formatPsdDescription'),
      },
      {
        value: 'svg',
        label: t('exportDialog.formatSvg'),
        description: t('exportDialog.formatSvgDescription'),
      },
    ],
    [t],
  );

  // SVG は画像を base64 でファイル内へ埋め込むため、ラスタを含めると目に見えて重くなる。
  const showSvgSizeHint =
    settings.format === 'svg' && (settings.includeArtwork || settings.includeWhitePlate);

  return (
    // 生成中に閉じると完了後のダウンロードが宙に浮くので、その間は閉じさせない。
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent closeLabel={t('exportDialog.close')}>
        <DialogHeader>
          <DialogTitle>{t('exportDialog.title')}</DialogTitle>
          <DialogDescription>{t('exportDialog.description')}</DialogDescription>
        </DialogHeader>

        <FieldSection title={t('exportDialog.format')}>
          <ChoiceCards
            idPrefix="export-format"
            value={settings.format}
            options={formatOptions}
            onValueChange={(format) => onSettingsChange({ format })}
            disabled={busy}
          />
        </FieldSection>

        <FieldSection title={t('exportDialog.contents')}>
          <CheckboxField
            id="export-include-artwork"
            label={t('exportDialog.includeArtwork')}
            checked={settings.includeArtwork}
            onCheckedChange={(includeArtwork) => onSettingsChange({ includeArtwork })}
            disabled={busy}
          />
          <CheckboxField
            id="export-include-white-plate"
            label={t('exportDialog.includeWhitePlate')}
            checked={settings.includeWhitePlate}
            onCheckedChange={(includeWhitePlate) => onSettingsChange({ includeWhitePlate })}
            disabled={busy}
            hint={t('exportDialog.whitePlateHint')}
          >
            {/* 白版の色。白版を含めないときは意味を持たないので無効化する。 */}
            <label className="text-muted-foreground flex items-center gap-2 text-xs">
              {t('exportDialog.whitePlateColor')}
              <input
                type="color"
                value={settings.whitePlateColor}
                onChange={(event) => onSettingsChange({ whitePlateColor: event.target.value })}
                disabled={busy || !settings.includeWhitePlate}
                className="border-input h-6 w-9 cursor-pointer rounded border bg-transparent p-0.5 disabled:cursor-not-allowed disabled:opacity-50"
              />
            </label>
          </CheckboxField>
          <CheckboxField
            id="export-separate-base"
            label={t('exportDialog.separateBase')}
            checked={hasBase && settings.separateBase}
            onCheckedChange={(separateBase) => onSettingsChange({ separateBase })}
            disabled={busy || !hasBase}
            hint={hasBase ? t('exportDialog.separateBaseHint') : t('exportDialog.noBaseHint')}
          />
        </FieldSection>

        {showSvgSizeHint && (
          <p className="text-muted-foreground text-xs">{t('exportDialog.svgSizeHint')}</p>
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            {t('exportDialog.cancel')}
          </Button>
          <Button type="button" onClick={onSubmit} disabled={!onSubmit || busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Download />}
            {busy ? t('exportDialog.submitting') : t('exportDialog.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
