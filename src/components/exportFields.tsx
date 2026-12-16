// エクスポート系ダイアログで共用する入力部品。
//
// 書き出しダイアログ（ExportDialog）とモックアップダイアログ（MockupDialog）は
// 「形式・種類を大きな選択肢から選ぶ → 含める内容をチェックで選ぶ」という同じ構成なので、
// 見た目と操作感をそろえるため部品をここへ集める。

import type { ReactNode } from 'react';

import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { cn } from '@/lib/utils';

/** ダイアログ内の 1 区画（見出し＋中身）。 */
export function FieldSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-2.5">
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
    </section>
  );
}

export interface ChoiceOption<T extends string> {
  value: T;
  label: string;
  description: string;
}

/**
 * 説明付きの大きな選択肢（ラジオ）。形式ごとの違いは名前だけでは伝わりにくいため、
 * 用途の一文を添えて選べるようにする。
 */
export function ChoiceCards<T extends string>({
  idPrefix,
  value,
  options,
  onValueChange,
  disabled = false,
  columns = 1,
}: {
  idPrefix: string;
  value: T;
  options: readonly ChoiceOption<T>[];
  onValueChange: (value: T) => void;
  disabled?: boolean;
  columns?: 1 | 2 | 3;
}) {
  return (
    <RadioGroup
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      disabled={disabled}
      className={cn('gap-2', columns === 2 && 'sm:grid-cols-2', columns === 3 && 'sm:grid-cols-3')}
    >
      {options.map((option) => {
        const id = `${idPrefix}-${option.value}`;
        return (
          <Label
            key={option.value}
            htmlFor={id}
            className={cn(
              'hover:bg-accent/50 flex cursor-pointer items-start gap-3 rounded-md border p-3 font-normal transition-colors',
              'has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5',
              disabled && 'cursor-not-allowed opacity-50',
            )}
          >
            <RadioGroupItem id={id} value={option.value} className="mt-0.5" />
            <span className="grid gap-1">
              <span className="text-sm leading-none font-medium">{option.label}</span>
              <span className="text-muted-foreground text-xs leading-snug">
                {option.description}
              </span>
            </span>
          </Label>
        );
      })}
    </RadioGroup>
  );
}

/** チェックボックス＋ラベル（＋任意の補足と右側の付属入力）。 */
export function CheckboxField({
  id,
  label,
  checked,
  onCheckedChange,
  disabled = false,
  hint,
  children,
}: {
  id: string;
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  /** ラベル下の補足（無効の理由・注意など）。 */
  hint?: string;
  /** ラベルの右に並べる付属の入力（白版の色など）。 */
  children?: ReactNode;
}) {
  return (
    <div className="flex items-start gap-2">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(next) => onCheckedChange(next === true)}
        disabled={disabled}
        className="mt-0.5"
      />
      <div className="grid flex-1 gap-1">
        <div className="flex min-h-4 items-center justify-between gap-2">
          <Label
            htmlFor={id}
            className={cn('text-sm font-normal', disabled && 'text-muted-foreground')}
          >
            {label}
          </Label>
          {children}
        </div>
        {hint && <p className="text-muted-foreground text-xs leading-snug">{hint}</p>}
      </div>
    </div>
  );
}
