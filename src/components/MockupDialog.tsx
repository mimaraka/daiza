// モックアップ画像（広告用の透過 PNG）の書き出しダイアログ。
//
// 加工・入稿用のデータ（ExportDialog）とは用途が違うため別のダイアログにする。
// 左に出力のプレビュー、右に設定を並べ、設定を変えるとプレビューを描き直す。
// プレビューは書き出しと同じ描画経路（export/mockup）を縮小寸法で通すので、構図・余白は
// 書き出し結果と一致する。設定・開閉は上位の ExportPanel が持ち、生成は onSubmit に委ねる。

import { Image, Loader2, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import {
  CheckboxField,
  ChoiceCards,
  FieldSection,
  type ChoiceOption,
} from '@/components/exportFields';
import { SizeInput } from '@/components/SizeInput';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { MockupImage } from '@/export/mockup';
import {
  mockupOutputSize,
  type MockupKind,
  type MockupSettings,
  type PixelSize,
} from '@/export/settings';
import { useTranslation } from '@/locales';

/** プレビューを描く長辺（px）。ダイアログ内の表示に足りる大きさに抑え、描き直しを軽くする。 */
const PREVIEW_MAX_EDGE = 720;

/** 設定の変更が落ち着くまで待つ時間（ms）。入力のたびに 3D を描き直さないため。 */
const PREVIEW_DEBOUNCE_MS = 250;

/** 透過部分が分かるよう、プレビューの背景に敷く市松模様。 */
const CHECKERBOARD_STYLE = {
  backgroundColor: '#ffffff',
  backgroundImage: 'repeating-conic-gradient(#e5e7eb 0% 25%, transparent 0% 50%)',
  backgroundSize: '16px 16px',
} as const;

/** 原寸が分かる前にリサイズを有効にしたときの仮の寸法。 */
const FALLBACK_SIZE: PixelSize = { width: 2048, height: 2048 };

export interface MockupDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: MockupSettings;
  onSettingsChange: (patch: Partial<MockupSettings>) => void;
  /** 台座がある（台座設計モード）か。無ければ「台座を描く」は意味を持たないので無効化する。 */
  hasBase: boolean;
  /** 書き出しを実行する。解析結果が無い場合は未指定で無効化される。 */
  onSubmit?: () => void;
  /** プレビュー（長辺 maxEdge 以下に縮めた出力）を描く。解析結果が無い場合は未指定。 */
  onRenderPreview?: (settings: MockupSettings, maxEdge: number) => Promise<MockupImage>;
  /** 生成中。3D は three の読み込みと描画に時間がかかるため、その間は操作を止める。 */
  busy: boolean;
}

interface PreviewState {
  /** このプレビューを描いた設定。最新の設定と違えば描き直し中とみなす。 */
  settings: MockupSettings;
  image: MockupImage | null;
  failed: boolean;
}

export function MockupDialog({
  open,
  onOpenChange,
  settings,
  onSettingsChange,
  hasBase,
  onSubmit,
  onRenderPreview,
  busy,
}: MockupDialogProps) {
  const { t } = useTranslation();
  const [preview, setPreview] = useState<PreviewState | null>(null);
  // 2D の原寸。リサイズの初期値と「原寸に戻す」に使う。3D のプレビュー中も覚えておく。
  const [natural2d, setNatural2d] = useState<PixelSize | null>(null);

  // 設定が落ち着いたらプレビューを描き直す。古い描画が後から返ってきても上書きしない。
  useEffect(() => {
    if (!open || !onRenderPreview) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      onRenderPreview(settings, PREVIEW_MAX_EDGE).then(
        (image) => {
          if (cancelled) {
            return;
          }
          setPreview({ settings, image, failed: false });
          if (image.natural2d) {
            setNatural2d(image.natural2d);
          }
        },
        (cause: unknown) => {
          // 原因を握り潰すと環境依存の失敗（WebGL 等）を追えないため、コンソールにだけ残す。
          console.error('Daiza: モックアップのプレビューに失敗しました', cause);
          if (!cancelled) {
            setPreview({ settings, image: null, failed: true });
          }
        },
      );
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, settings, onRenderPreview]);

  const kindOptions = useMemo<readonly ChoiceOption<MockupKind>[]>(
    () => [
      {
        value: '3d',
        label: t('mockupDialog.kind3d'),
        description: t('mockupDialog.kind3dDescription'),
      },
      {
        value: '2d',
        label: t('mockupDialog.kind2d'),
        description: t('mockupDialog.kind2dDescription'),
      },
    ],
    [t],
  );

  const outputSize = mockupOutputSize(settings, natural2d);
  const rendering = open && !!onRenderPreview && preview?.settings !== settings;

  const handleResize2dChange = (resize2d: boolean) => {
    // 初めて有効にしたときは原寸を初期値にする（縦横比固定のまま大きさだけ変えられる）。
    onSettingsChange(
      resize2d && !settings.size2d
        ? { resize2d, size2d: natural2d ?? FALLBACK_SIZE }
        : { resize2d },
    );
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent closeLabel={t('exportDialog.close')} className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t('mockupDialog.title')}</DialogTitle>
          <DialogDescription>{t('mockupDialog.description')}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_20rem]">
          {/* プレビュー：出力の縦横比のまま枠に収める。透過部分は市松模様で示す。 */}
          <div className="flex min-w-0 flex-col gap-2">
            <div
              className="relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-md border"
              style={CHECKERBOARD_STYLE}
            >
              {preview?.image && (
                <img
                  src={preview.image.dataUrl}
                  alt={t('mockupDialog.previewAlt')}
                  className="max-h-full max-w-full object-contain"
                />
              )}
              {preview?.failed && !rendering && (
                <p className="text-muted-foreground px-4 text-center text-sm">
                  {t('mockupDialog.previewFailed')}
                </p>
              )}
              {rendering && (
                <div className="bg-background/60 absolute inset-0 flex items-center justify-center">
                  <Loader2 className="text-muted-foreground size-6 animate-spin" />
                </div>
              )}
            </div>
            <p className="text-muted-foreground text-xs tabular-nums">
              {outputSize
                ? t('mockupDialog.outputSize', { ...outputSize })
                : t('mockupDialog.outputSizeUnknown')}
            </p>
          </div>

          <div className="grid content-start gap-5">
            <FieldSection title={t('mockupDialog.kind')}>
              <ChoiceCards
                idPrefix="mockup-kind"
                value={settings.kind}
                options={kindOptions}
                onValueChange={(kind) => onSettingsChange({ kind })}
                disabled={busy}
              />
            </FieldSection>

            {settings.kind === '3d' ? (
              <FieldSection title={t('mockupDialog.size')}>
                <SizeInput
                  idPrefix="mockup-size3d"
                  value={settings.size3d}
                  onChange={(size3d) => onSettingsChange({ size3d })}
                  disabled={busy}
                />
              </FieldSection>
            ) : (
              <>
                <FieldSection title={t('mockupDialog.options')}>
                  <CheckboxField
                    id="mockup-show-base"
                    label={t('mockupDialog.showBase')}
                    checked={hasBase && settings.showBase}
                    onCheckedChange={(showBase) => onSettingsChange({ showBase })}
                    disabled={busy || !hasBase}
                    {...(hasBase ? {} : { hint: t('exportDialog.noBaseHint') })}
                  />
                  <CheckboxField
                    id="mockup-shadow"
                    label={t('mockupDialog.shadow')}
                    checked={settings.shadow}
                    onCheckedChange={(shadow) => onSettingsChange({ shadow })}
                    disabled={busy}
                  />
                </FieldSection>
                <FieldSection title={t('mockupDialog.size')}>
                  <CheckboxField
                    id="mockup-resize2d"
                    label={t('mockupDialog.resize')}
                    checked={settings.resize2d}
                    onCheckedChange={handleResize2dChange}
                    disabled={busy}
                    hint={t(
                      settings.resize2d ? 'mockupDialog.resizeHint' : 'mockupDialog.noResizeHint',
                    )}
                  />
                  {settings.resize2d && settings.size2d && (
                    <>
                      <SizeInput
                        idPrefix="mockup-size2d"
                        value={settings.size2d}
                        onChange={(size2d) => onSettingsChange({ size2d })}
                        disabled={busy}
                      />
                      {natural2d && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="justify-self-start"
                          onClick={() => onSettingsChange({ size2d: natural2d })}
                          disabled={busy}
                        >
                          <RotateCcw />
                          {t('mockupDialog.resetToNatural', { ...natural2d })}
                        </Button>
                      )}
                    </>
                  )}
                </FieldSection>
              </>
            )}
          </div>
        </div>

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
            {busy ? <Loader2 className="animate-spin" /> : <Image />}
            {busy ? t('exportDialog.submitting') : t('exportDialog.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
