// 台座の絵柄（任意形状 PNG）からカットライン（台座の外形）を起こす。
//
// SPEC「台座の絵柄」に対応する。台座 PNG は形ではなく**台座へ印刷する絵柄**として扱い、外形は
// フィギュアと同じ手順（二値化 → 余白オフセット（EDT 膨張）→ 隙間埋め → パーツ連結 → 平滑化）で
// 作る。手順の実装（analysis/contour・distance）はフィギュアと共有し、パラメータだけを台座用
// （baseAlphaThreshold / baseCutLineMarginMm / baseCutLineSmoothing / baseGapFillThresholdMm /
// baseMinBridgeWidthMm）に差し替える。差込部の合流はない（台座にはスリットを穴として切るだけ）。
//
// スケール：絵柄を歪めないよう**一様スケール**とし、基準は台座幅にとる。台座幅は「カットラインの
// 外接幅」なので、フィギュア高さと同じ考え方で
//
//   mm_per_pixel = (台座幅 − 余白 × 2) / 絵柄の幅(px)
//
// とする（絵柄の幅は不透明領域の左右端の点間距離。PNG の透明余白の量で実寸が変わらない）。
// 奥行は絵柄のアスペクト比から決まり、台座奥行パラメータは使わない。
//
// 重いのは二値化・膨張・カットライン抽出（いずれも O(W×H)）で、フィギュアと同じく依存パラメータを
// 鍵に段ごとメモ化する。スケールが台座幅に依存するため、台座幅の変更では膨張以降が再計算される
// （フィギュア側のメモには影響しない）。
//
// React には依存しない純粋ロジック。失敗は例外ではなく型付きの結果で返す。

import { buildCutlineMask, cutlineFromMask } from '@/analysis/contour';
import type { DilatedMask } from '@/analysis/distance';
import type { AnalysisErrorKind, AnalysisParameters, Contour } from '@/model/types';
import { opaqueColumnRange, thresholdAlphaPlane } from '@/utils/image';

/** 台座 PNG の画像不変量（α プレーン）。フィギュアの ImageAnalysis と同じ形。 */
export interface BaseImageAnalysis {
  alpha: Uint8Array;
  width: number;
  height: number;
}

/** しきい値で二値化した台座 PNG。 */
interface BaseBinary {
  mask: Uint8Array;
  /** 絵柄（不透明領域）の左端〜右端の点間距離(px)。スケールの基準。 */
  artworkWidthPixels: number;
}

/**
 * 台座カットラインのメモ。段は 3 つ：二値化（しきい値）／膨張マスク（＋スケール・余白）／
 * カットライン（＋隙間埋め・平滑化・連結幅）。台座画像ごとに 1 つ持ち、画像が変われば取り替える。
 */
export interface BaseCutlineMemo {
  binaryKey: number | null;
  binary: BaseBinary | null;
  maskKey: string | null;
  mask: DilatedMask | null;
  contourKey: string | null;
  contour: Contour | null;
}

/** 空のメモを作る。 */
export function createBaseCutlineMemo(): BaseCutlineMemo {
  return {
    binaryKey: null,
    binary: null,
    maskKey: null,
    mask: null,
    contourKey: null,
    contour: null,
  };
}

/** 台座カットラインの失敗種別。 */
export type BaseCutlineErrorKind = Extract<
  AnalysisErrorKind,
  'baseShapeEmptyPng' | 'baseScaleFailed' | 'baseShapeFailed'
>;

/** 台座カットラインの成否。contour は台座 PNG のピクセル座標（下方向 = 前）。 */
export type BaseCutlineOutcome =
  { ok: true; contour: Contour; mmPerPixel: number } | { ok: false; kind: BaseCutlineErrorKind };

/** 二値化（しきい値だけが鍵）。不透明画素が残らなければ null（失敗もメモする）。 */
function binarize(
  image: BaseImageAnalysis,
  threshold: number,
  memo?: BaseCutlineMemo,
): BaseBinary | null {
  if (memo && memo.binaryKey === threshold) {
    return memo.binary;
  }
  const mask = thresholdAlphaPlane(image.alpha, threshold);
  const columns = opaqueColumnRange(mask, image.width, image.height);
  // 1 列しか無い退化画像でもゼロ除算しないよう下限 1 を置く（フィギュアの高さと同じ扱い）。
  const binary = columns
    ? { mask, artworkWidthPixels: Math.max(1, columns.maxX - columns.minX) }
    : null;
  if (memo) {
    memo.binaryKey = threshold;
    memo.binary = binary;
  }
  return binary;
}

/**
 * 台座 PNG のスケール(mm/px)。台座幅（＝カットラインの外接幅）から左右の余白を除いた幅を、
 * 絵柄の幅(px)で割る。余白だけで台座幅を使い切る指定は計算不能として NaN を返す。
 */
export function computeBaseMmPerPixel(
  params: Pick<AnalysisParameters, 'baseWidthMm' | 'baseCutLineMarginMm'>,
  artworkWidthPixels: number,
): number {
  const artworkWidthMm = params.baseWidthMm - params.baseCutLineMarginMm * 2;
  if (!(artworkWidthMm > 0) || !(artworkWidthPixels > 0)) {
    return Number.NaN;
  }
  return artworkWidthMm / artworkWidthPixels;
}

/**
 * 台座 PNG とパラメータから台座のカットラインを求める。
 *
 * 失敗は 3 種：不透明画素が残らない（しきい値が高すぎる）→ baseShapeEmptyPng、台座幅が余白×2 以下
 * → baseScaleFailed、輪郭が退化 → baseShapeFailed。
 */
export function buildBaseCutline(
  image: BaseImageAnalysis,
  params: AnalysisParameters,
  memo?: BaseCutlineMemo,
): BaseCutlineOutcome {
  const binary = binarize(image, params.baseAlphaThreshold, memo);
  if (!binary) {
    return { ok: false, kind: 'baseShapeEmptyPng' };
  }

  const mmPerPixel = computeBaseMmPerPixel(params, binary.artworkWidthPixels);
  if (!Number.isFinite(mmPerPixel) || mmPerPixel <= 0) {
    return { ok: false, kind: 'baseScaleFailed' };
  }

  const maskKey = [params.baseAlphaThreshold, mmPerPixel, params.baseCutLineMarginMm].join('/');
  let dilated: DilatedMask;
  if (memo && memo.maskKey === maskKey && memo.mask) {
    dilated = memo.mask;
  } else {
    dilated = buildCutlineMask(
      binary.mask,
      image.width,
      image.height,
      params.baseCutLineMarginMm / mmPerPixel,
    );
    if (memo) {
      memo.maskKey = maskKey;
      memo.mask = dilated;
    }
  }

  const contourKey = [
    maskKey,
    params.baseGapFillThresholdMm,
    params.baseCutLineSmoothing,
    params.baseMinBridgeWidthMm,
  ].join('/');
  let contour: Contour;
  if (memo && memo.contourKey === contourKey && memo.contour) {
    contour = memo.contour;
  } else {
    contour = cutlineFromMask(
      dilated,
      params.baseGapFillThresholdMm / mmPerPixel,
      params.baseCutLineSmoothing,
      params.baseMinBridgeWidthMm / mmPerPixel,
    );
    if (memo) {
      memo.contourKey = contourKey;
      memo.contour = contour;
    }
  }

  if (contour.length < 3) {
    return { ok: false, kind: 'baseShapeFailed' };
  }
  return { ok: true, contour, mmPerPixel };
}
