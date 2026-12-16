// 出力画像の寸法（幅 × 高さ px）の入力。
//
// 入力途中の文字列（空欄・範囲外）をそのまま設定へ流すと、プレビューが途中の値で
// 何度も描き直されたり 0px の画像を作ろうとしたりする。そこで編集中の文字列は手元に持ち、
// 確定（フォーカスを外す・Enter）したときだけ範囲内へ丸めて親へ渡す。
//
// 縦横比の固定は既定で ON。2D の原寸や 3D の正方形など、元の比率を崩さずに大きさだけ
// 変えたいことが多いため。固定中は片方を確定すると、もう片方を比率から導く。

import { Link, Unlink } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { clampMockupSize, MOCKUP_SIZE_RANGE, type PixelSize } from '@/export/settings';
import { useTranslation } from '@/locales';

type Field = 'width' | 'height';

export interface SizeInputProps {
  idPrefix: string;
  value: PixelSize;
  onChange: (value: PixelSize) => void;
  disabled?: boolean;
}

export function SizeInput({ idPrefix, value, onChange, disabled = false }: SizeInputProps) {
  const { t } = useTranslation();
  const [locked, setLocked] = useState(true);
  // 編集中のフィールドとその文字列。確定するまで value は変えない。
  const [draft, setDraft] = useState<{ field: Field; text: string } | null>(null);

  const commit = () => {
    if (!draft) {
      return;
    }
    const parsed = Number.parseFloat(draft.text);
    setDraft(null);
    if (!Number.isFinite(parsed)) {
      return;
    }
    const next = clampMockupSize(parsed);
    if (!locked) {
      onChange({ ...value, [draft.field]: next });
      return;
    }
    // 比率は確定直前の値から取る（固定を ON にした時点の比率がそのまま保たれる）。
    const ratio = value.width / value.height;
    onChange(
      draft.field === 'width'
        ? { width: next, height: clampMockupSize(next / ratio) }
        : { width: clampMockupSize(next * ratio), height: next },
    );
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      commit();
    } else if (event.key === 'Escape' && draft) {
      // ダイアログ自体を閉じず、編集だけを取り消す。
      event.stopPropagation();
      setDraft(null);
    }
  };

  const field = (name: Field, label: string) => {
    const id = `${idPrefix}-${name}`;
    return (
      <div className="grid flex-1 gap-1">
        <Label htmlFor={id} className="text-muted-foreground text-xs font-normal">
          {label}
        </Label>
        <div className="relative">
          <Input
            id={id}
            type="number"
            inputMode="numeric"
            min={MOCKUP_SIZE_RANGE.min}
            max={MOCKUP_SIZE_RANGE.max}
            step={1}
            value={draft?.field === name ? draft.text : String(value[name])}
            onChange={(event) => setDraft({ field: name, text: event.target.value })}
            onBlur={commit}
            onKeyDown={handleKeyDown}
            disabled={disabled}
            className="pr-8 tabular-nums"
          />
          <span className="text-muted-foreground pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs">
            px
          </span>
        </div>
      </div>
    );
  };

  return (
    <div className="grid gap-1.5">
      <div className="flex items-end gap-1.5">
        {field('width', t('mockupDialog.width'))}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant={locked ? 'secondary' : 'ghost'}
              size="icon"
              onClick={() => setLocked((prev) => !prev)}
              disabled={disabled}
              aria-pressed={locked}
              aria-label={t('mockupDialog.lockAspect')}
            >
              {locked ? <Link /> : <Unlink />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('mockupDialog.lockAspect')}</TooltipContent>
        </Tooltip>
        {field('height', t('mockupDialog.height'))}
      </div>
      <p className="text-muted-foreground text-xs">
        {t('mockupDialog.sizeRange', MOCKUP_SIZE_RANGE)}
      </p>
    </div>
  );
}
