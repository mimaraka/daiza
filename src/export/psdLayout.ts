// PSD エクスポートのレイアウト（純粋ロジック、React / DOM 非依存）。
//
// PSD はラスタ形式なので、SVG / .ai と違って「mm 実寸の図形」をそのまま書けない。
// そこで export/geometry の mm 幾何を**ピクセル格子**へ写し、
//   ・どの大きさのキャンバスを取るか（余白込みの外接範囲）
//   ・絵柄をキャンバスのどこへ置くか
//   ・カットライン等をどのベジェパスとして埋め込むか
// を決めるところまでをこのモジュールが担う。canvas への描画と PSD バイナリ化は DOM と
// ag-psd に依存するので export/psd へ分ける（こちらは Node でも検証できる）。
//
// 解像度はフィギュアの入力画像に合わせる（SPEC「PSD 出力」）。キャンバスの原点を
// フィギュア画像の画素格子へ整数でそろえるため、フィギュアの絵柄はリサンプルされず
// 1 画素 = 1 画素で載る。台座の絵柄（任意形状 PNG）だけは解像度が異なり得るので、
// フィギュアと同じ px/mm へリサンプルする前提で実数の配置矩形を返す。

import {
  buildExportGeometry,
  EXPORT_COLORS,
  MARGIN_MM,
  strokeWidthMm,
  type RectMm,
} from '@/export/geometry';
import type { AnalysisResult, Point } from '@/model/types';
import {
  closedPolylineCurve,
  closedRoundedCorners,
  mapCurve,
  type ClosedCurve,
} from '@/utils/curve';

/**
 * PSD の書き出しプロファイル。レイヤ名・パス名など「入稿先ごとに変わり得る
 * 体裁」をここへ集め、幾何（このモジュール）や描画（export/psd）から切り離す。
 * 印刷所ごとのテンプレートへ合わせるときは、プロファイルを足すだけで済むようにする。
 */
export interface PsdProfile {
  /** 識別子（将来 UI で選ぶときのキー）。 */
  id: string;
  /** 各要素のレイヤ名。同じ名前でパスパネルの保存パスも作る。 */
  names: Record<PsdLayerKind, string>;
  /** 線データ（カットライン等）を、保存パスに加えてラスタの線レイヤとしても描くか。 */
  lineLayers: boolean;
}

/** PSD に現れるレイヤの種類。並びは下（背面）から上（前面）の順。 */
export const PSD_LAYER_ORDER = [
  'whitePlate',
  'artwork',
  'baseOutline',
  'slit',
  'slot',
  'hole',
  'cutline',
] as const;

export type PsdLayerKind = (typeof PSD_LAYER_ORDER)[number];

/** 線データのレイヤ（＝保存パスを伴うもの）。 */
export type PsdVectorKind = Exclude<PsdLayerKind, 'whitePlate' | 'artwork'>;

/**
 * 既定プロファイル。線の色は SVG / .ai と同じ配色にする（どの成果物でも同じ要素が同じ色に見えるように）。
 */
export const DEFAULT_PSD_PROFILE: PsdProfile = {
  id: 'daiza',
  names: {
    whitePlate: '白版',
    artwork: '絵柄',
    baseOutline: '台座外形',
    slit: 'スリット',
    slot: '差込口',
    hole: 'キーホルダー穴',
    cutline: 'カットライン',
  },
  lineLayers: true,
};

/** 要素ごとの線色。SVG / .ai と共有する配色。 */
const VECTOR_COLORS: Record<PsdVectorKind, string> = {
  cutline: EXPORT_COLORS.contour,
  slot: EXPORT_COLORS.slot,
  hole: EXPORT_COLORS.hole,
  baseOutline: EXPORT_COLORS.base,
  slit: EXPORT_COLORS.slot,
};

/** キャンバス上の矩形（px）。台座の絵柄では実数になり得る。 */
export interface RectPx {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 埋め込むラスタ（絵柄）の配置。 */
export interface PsdRasterPlacement {
  /** figure = フィギュアの入力画像、baseArtwork = 台座の絵柄（任意形状 PNG）。 */
  source: 'figure' | 'baseArtwork';
  /** キャンバス上の配置（px）。figure は整数（リサンプルなし）。 */
  rect: RectPx;
  /** 白版を切り抜く不透明判定しきい値（0〜1）。解析の判定と同じ値を使う。 */
  alphaThreshold: number;
}

/** 線データ 1 要素（複数のサブパスを持ち得る：差込口 = 首部＋ツメ）。 */
export interface PsdVectorElement {
  kind: PsdVectorKind;
  color: string;
  /** キャンバス座標（px）の閉曲線。 */
  subpaths: ClosedCurve[];
}

/** 1 つの PSD ファイルぶんのレイアウト。 */
export interface PsdDocumentLayout {
  /** combined = 1 枚に面付け、figure / base = 別ファイルに分けたときの各片。 */
  part: 'combined' | 'figure' | 'base';
  width: number;
  height: number;
  /** 解像度（px/mm）。フィギュアの入力画像と同じ。 */
  pxPerMm: number;
  /** 解像度（DPI）。Photoshop が実寸を表示できるよう PSD へ書き込む。 */
  dpi: number;
  /** 線レイヤを描く太さ（px）。SVG / .ai と同じ基準（図の対角の 0.3%）。 */
  strokeWidthPx: number;
  rasters: PsdRasterPlacement[];
  vectors: PsdVectorElement[];
}

/** buildPsdLayouts の切り替え。 */
export interface PsdLayoutOptions {
  /** 台座を別ファイルに分けるか（台座が無い keychain モードでは無視される）。 */
  separateBase: boolean;
  /** フィギュア画像の不透明判定しきい値（パラメータのアルファ閾値）。 */
  alphaThreshold: number;
  /**
   * 絵柄の配置（ラスタ）を含めるか。絵柄・白版のどちらも書き出さないときは false にし、
   * キャンバスを線データだけの外接範囲で取る。
   */
  includeRasters: boolean;
}

/** 4 隅の矩形を辺が直線の閉曲線にする。 */
function rectCurve(rect: RectMm): ClosedCurve | null {
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  return closedPolylineCurve([
    { x: rect.x, y: rect.y },
    { x: right, y: rect.y },
    { x: right, y: bottom },
    { x: rect.x, y: bottom },
  ]);
}

/** 円を 4 本の 3 次ベジェで表す（四分円ごとのハンドル長 = 4/3·(√2−1)·r の定番近似）。 */
function circleCurve(center: Point, radius: number): ClosedCurve {
  const k = (4 / 3) * (Math.SQRT2 - 1) * radius;
  const { x, y } = center;
  return {
    start: { x: x + radius, y },
    segments: [
      {
        c1: { x: x + radius, y: y + k },
        c2: { x: x + k, y: y + radius },
        end: { x, y: y + radius },
      },
      {
        c1: { x: x - k, y: y + radius },
        c2: { x: x - radius, y: y + k },
        end: { x: x - radius, y },
      },
      {
        c1: { x: x - radius, y: y - k },
        c2: { x: x - k, y: y - radius },
        end: { x, y: y - radius },
      },
      {
        c1: { x: x + k, y: y - radius },
        c2: { x: x + radius, y: y - k },
        end: { x: x + radius, y },
      },
    ],
  };
}

/** 曲線の端点・制御点をすべて集める（ベジェは制御点の凸包に収まるので外接の上界になる）。 */
function curvePoints(curve: ClosedCurve): Point[] {
  return [curve.start, ...curve.segments.flatMap((s) => [s.c1, s.c2, s.end])];
}

/** mm 座標の要素一式（ピクセル化の前段）。 */
interface PartMm {
  rasters: { source: PsdRasterPlacement['source']; rect: RectMm; alphaThreshold: number }[];
  vectors: { kind: PsdVectorKind; subpaths: ClosedCurve[] }[];
}

/**
 * 解析結果から、書き出す PSD（1 枚または 2 枚）のレイアウトを作る。
 *
 * 台座の絵柄が解析結果に無い（印刷 OFF・任意形状以外）ときは baseArtwork を含めない。
 */
export function buildPsdLayouts(
  result: AnalysisResult,
  options: PsdLayoutOptions,
): PsdDocumentLayout[] {
  const geometry = buildExportGeometry(result, { includeImage: true });

  const contourCurve =
    closedRoundedCorners(geometry.contour, { sharpCorners: geometry.sharpCorners }) ??
    closedPolylineCurve(geometry.contour);

  const figure: PartMm = { rasters: [], vectors: [] };
  if (options.includeRasters && geometry.image) {
    figure.rasters.push({
      source: 'figure',
      rect: geometry.image,
      alphaThreshold: options.alphaThreshold,
    });
  }
  if (contourCurve) {
    figure.vectors.push({ kind: 'cutline', subpaths: [contourCurve] });
  }
  const slotCurves = [geometry.neck, geometry.tab]
    .map((rect) => (rect ? rectCurve(rect) : null))
    .filter((curve): curve is ClosedCurve => curve !== null);
  if (slotCurves.length > 0) {
    figure.vectors.push({ kind: 'slot', subpaths: slotCurves });
  }
  if (geometry.hole) {
    figure.vectors.push({
      kind: 'hole',
      subpaths: [circleCurve(geometry.hole.center, geometry.hole.radius)],
    });
  }

  const base: PartMm = { rasters: [], vectors: [] };
  const artwork = result.base?.footprint.artwork;
  if (options.includeRasters && geometry.baseImage && artwork) {
    base.rasters.push({
      source: 'baseArtwork',
      rect: geometry.baseImage,
      alphaThreshold: artwork.alphaThreshold,
    });
  }
  if (geometry.base) {
    base.vectors.push({ kind: 'baseOutline', subpaths: [geometry.base.curve] });
  }
  const slitCurve = geometry.baseSlot ? rectCurve(geometry.baseSlot) : null;
  if (slitCurve) {
    base.vectors.push({ kind: 'slit', subpaths: [slitCurve] });
  }

  const hasBase = base.rasters.length > 0 || base.vectors.length > 0;
  if (options.separateBase && hasBase) {
    return [
      layoutPart('figure', figure, result.mmPerPixel),
      layoutPart('base', base, result.mmPerPixel),
    ];
  }
  return [
    layoutPart(
      'combined',
      {
        rasters: [...figure.rasters, ...base.rasters],
        vectors: [...figure.vectors, ...base.vectors],
      },
      result.mmPerPixel,
    ),
  ];
}

/**
 * mm の要素一式を、フィギュア画像の画素格子にそろえたキャンバスへ写す。
 *
 * キャンバス原点は「フィギュア画像の画素 (0,0) から整数画素ずれた位置」に取る。
 * mm 座標の原点はフィギュア画像の左上（export/geometry）なので、外接範囲（余白込み）を
 * mmPerPixel で割って外側へ丸めれば、画像は整数オフセットに載り、リサンプルが要らない。
 */
function layoutPart(
  part: PsdDocumentLayout['part'],
  elements: PartMm,
  mmPerPixel: number,
): PsdDocumentLayout {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const raster of elements.rasters) {
    xs.push(raster.rect.x, raster.rect.x + raster.rect.width);
    ys.push(raster.rect.y, raster.rect.y + raster.rect.height);
  }
  for (const vector of elements.vectors) {
    for (const p of vector.subpaths.flatMap(curvePoints)) {
      xs.push(p.x);
      ys.push(p.y);
    }
  }

  const left = Math.floor((Math.min(...xs) - MARGIN_MM) / mmPerPixel);
  const top = Math.floor((Math.min(...ys) - MARGIN_MM) / mmPerPixel);
  const right = Math.ceil((Math.max(...xs) + MARGIN_MM) / mmPerPixel);
  const bottom = Math.ceil((Math.max(...ys) + MARGIN_MM) / mmPerPixel);

  const toPx = (p: Point): Point => ({ x: p.x / mmPerPixel - left, y: p.y / mmPerPixel - top });
  const width = right - left;
  const height = bottom - top;
  const pxPerMm = 1 / mmPerPixel;

  return {
    part,
    width,
    height,
    pxPerMm,
    dpi: 25.4 * pxPerMm,
    strokeWidthPx:
      strokeWidthMm({ x: 0, y: 0, width: width * mmPerPixel, height: height * mmPerPixel }) *
      pxPerMm,
    rasters: elements.rasters.map((raster) => {
      const origin = toPx({ x: raster.rect.x, y: raster.rect.y });
      return {
        source: raster.source,
        alphaThreshold: raster.alphaThreshold,
        rect: {
          // フィギュアは mm→px の往復で生じる浮動小数の誤差を落とし、厳密に整数へ載せる。
          x: raster.source === 'figure' ? Math.round(origin.x) : origin.x,
          y: raster.source === 'figure' ? Math.round(origin.y) : origin.y,
          width: raster.rect.width * pxPerMm,
          height: raster.rect.height * pxPerMm,
        },
      };
    }),
    vectors: elements.vectors.map((vector) => ({
      kind: vector.kind,
      color: VECTOR_COLORS[vector.kind],
      subpaths: vector.subpaths.map((curve) => mapCurve(curve, toPx)),
    })),
  };
}

/** Photoshop のパスの 1 アンカー（ag-psd の BezierKnot と同じ形）。 */
export interface PsdKnot {
  /** アンカーを挟むハンドルが一直線上にある（スムーズポイント）か。 */
  linked: boolean;
  /** [入りハンドル x, y, アンカー x, y, 出ハンドル x, y]（px）。 */
  points: [number, number, number, number, number, number];
}

/** ハンドルが一直線とみなす許容（単位ベクトルの外積）。 */
const LINKED_EPSILON = 1e-3;

/**
 * 閉曲線を Photoshop のパス形式（アンカー＋前後ハンドル）へ変換する。
 *
 * ClosedCurve は「区間（始点→c1→c2→終点）」の列、Photoshop は「アンカーごとに
 * 入り／出ハンドルを持つ」形式。アンカー i の入りハンドルは直前区間の c2、出ハンドルは
 * この区間の c1 に当たる。
 */
export function curveToPsdKnots(curve: ClosedCurve): PsdKnot[] {
  const { segments } = curve;
  const n = segments.length;
  return segments.map((segment, i) => {
    const anchor = i === 0 ? curve.start : (segments[i - 1]?.end ?? curve.start);
    const incoming = segments[(i - 1 + n) % n]?.c2 ?? anchor;
    const outgoing = segment.c1;
    return {
      linked: isSmooth(incoming, anchor, outgoing),
      points: [incoming.x, incoming.y, anchor.x, anchor.y, outgoing.x, outgoing.y],
    };
  });
}

/** 入り→アンカー→出 が同じ向きの一直線か（＝角を作らない滑らかな点か）。 */
function isSmooth(incoming: Point, anchor: Point, outgoing: Point): boolean {
  const ax = anchor.x - incoming.x;
  const ay = anchor.y - incoming.y;
  const bx = outgoing.x - anchor.x;
  const by = outgoing.y - anchor.y;
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (la === 0 || lb === 0) {
    return false;
  }
  const cross = (ax * by - ay * bx) / (la * lb);
  const dot = ax * bx + ay * by;
  return Math.abs(cross) < LINKED_EPSILON && dot > 0;
}
