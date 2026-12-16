// エクスポートの設定（純粋ロジック、React / DOM 非依存）。
//
// SVG / Illustrator(.ai) / Photoshop(.psd) は「同じ図形を別の形式へ書き出す」だけなので、
// 何を含めるか（絵柄・白版・台座の分割）は形式に依らず共通の設定で決める。形式ごとに
// 別々の切り替えを持たせると、同じ意図でも形式によって出力の中身が食い違うため。
// モックアップ（広告用 PNG）は成果物の性質が違うので別の設定にする。

import type { AnalysisResult } from '@/model/types';

/** 書き出す形式。 */
export type ExportFormat = 'svg' | 'ai' | 'psd';

/**
 * 1 ファイルぶんの範囲。combined = フィギュアと台座を 1 枚に面付け、
 * figure / base = 台座を別ファイルに分けたときの各片。
 */
export type ExportPart = 'combined' | 'figure' | 'base';

/** SVG / .ai / .psd に共通の書き出し設定。 */
export interface ExportSettings {
  format: ExportFormat;
  /** 絵柄画像（フィギュア・台座の絵柄）を含めるか。 */
  includeArtwork: boolean;
  /** 白版（絵柄の不透明領域の塗り）をレイヤとして含めるか。 */
  includeWhitePlate: boolean;
  /** 白版を塗る色（#rrggbb）。入稿先によっては特色の指定色で塗る運用があるため可変にする。 */
  whitePlateColor: string;
  /** 台座を別ファイルに分けるか（台座の無いキーホルダーでは無視される）。 */
  separateBase: boolean;
}

/**
 * 既定値。入稿用の「絵柄付きアウトライン＋白版」をそのまま得られる構成にする
 * （実物は白版の上に絵柄が載るので、どちらも欠かせないのが通常の入稿形態）。
 */
export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  format: 'ai',
  includeArtwork: true,
  includeWhitePlate: true,
  whitePlateColor: '#ffffff',
  separateBase: false,
};

/** 形式ごとのファイル拡張子。 */
export const EXPORT_EXTENSIONS: Record<ExportFormat, string> = {
  svg: 'svg',
  ai: 'ai',
  psd: 'psd',
};

/**
 * 書き出すファイルの範囲を決める。台座を分ける指定があり、かつ台座がある（台座設計モード）
 * ときだけ 2 ファイルに分ける。
 */
export function exportParts(result: AnalysisResult, separateBase: boolean): ExportPart[] {
  return separateBase && result.base && result.slot ? ['figure', 'base'] : ['combined'];
}

/**
 * 埋め込むラスタ（絵柄・白版）の一式。T は形式ごとの受け渡し方
 * （SVG = data URL、.ai = PNG バイト列）。指定されたものだけを出力する。
 */
export interface ExportRasters<T> {
  artwork?: RasterPair<T>;
  whitePlate?: RasterPair<T>;
}

/** フィギュアと台座の絵柄（任意形状 PNG）の組。 */
export interface RasterPair<T> {
  figure?: T;
  base?: T;
}

/** ラスタを 1 つでも含むか（含むときだけ外接範囲に画像の矩形を加える）。 */
export function hasRasters<T>(rasters: ExportRasters<T>): boolean {
  return [rasters.artwork, rasters.whitePlate].some(
    (pair) => pair !== undefined && (pair.figure !== undefined || pair.base !== undefined),
  );
}

/** モックアップの種類。 */
export type MockupKind = '2d' | '3d';

/** 出力画像の寸法（px）。 */
export interface PixelSize {
  width: number;
  height: number;
}

/**
 * 出力寸法の入力範囲（px）。下限は絵として成り立つ最小、上限は WebGL の描画バッファと
 * canvas の面積上限に多くの環境で収まる値（これを超えると黙って真っ黒・空になる）。
 */
export const MOCKUP_SIZE_RANGE = { min: 16, max: 8192 } as const;

/** 寸法を入力範囲の整数へ丸める。 */
export function clampMockupSize(value: number): number {
  if (!Number.isFinite(value)) {
    return MOCKUP_SIZE_RANGE.min;
  }
  return Math.min(MOCKUP_SIZE_RANGE.max, Math.max(MOCKUP_SIZE_RANGE.min, Math.round(value)));
}

/** モックアップ画像の書き出し設定。 */
export interface MockupSettings {
  kind: MockupKind;
  /** 2D：台座を描くか（台座の無いキーホルダーでは無視される）。 */
  showBase: boolean;
  /** 2D：影を付けるか。 */
  shadow: boolean;
  /** 2D：リサイズするか。しなければ入力画像の解像度（＝原寸）で出す。 */
  resize2d: boolean;
  /**
   * 2D：リサイズ後の寸法。未設定（null）の間は原寸を初期値として使う
   * （原寸は解析結果と画像で決まるので、初めてリサイズを有効にしたときに埋める）。
   */
  size2d: PixelSize | null;
  /** 3D：出力画像の寸法。 */
  size3d: PixelSize;
}

export const DEFAULT_MOCKUP_SETTINGS: MockupSettings = {
  kind: '3d',
  showBase: true,
  shadow: true,
  resize2d: false,
  size2d: null,
  size3d: { width: 2048, height: 2048 },
};

/**
 * 設定から出力寸法を決める。2D でリサイズしないとき（または寸法が未設定のとき）は原寸
 * （natural2d）。原寸がまだ分からなければ null。
 */
export function mockupOutputSize(
  settings: MockupSettings,
  natural2d: PixelSize | null,
): PixelSize | null {
  if (settings.kind === '3d') {
    return settings.size3d;
  }
  return settings.resize2d && settings.size2d ? settings.size2d : natural2d;
}

/** 長辺が maxEdge 以下になるよう縮める（拡大はしない）。プレビュー用。 */
export function scaleToMaxEdge(size: PixelSize, maxEdge: number): PixelSize {
  const scale = Math.min(1, maxEdge / Math.max(size.width, size.height));
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  };
}
