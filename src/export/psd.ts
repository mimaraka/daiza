// Photoshop (.psd) エクスポート（DOM 依存のアダプタ層）。
//
// レイアウト（キャンバス寸法・絵柄の配置・パスの座標）は export/psdLayout が純粋に決める。
// 本モジュールは それを canvas へ描き（絵柄・白版・線）、ag-psd で PSD バイナリへ
// 組み立てるだけを担う。canvas を使うため export/raster と同じく DOM に依存する。
//
// ag-psd は dynamic import する：PSD はエクスポートを押した時にしか要らない一方で、
// ライブラリ（＋圧縮の pako）は小さくないため、初期バンドルへ載せない（.ai の pdf-lib と同じ方針）。
//
// カットライン等の線データは**パスパネルの保存パス**として埋め込む（SPEC「PSD 出力」）。
// ラスタの線だけでは加工データとして使えないため。見た目の確認用に、同名の線レイヤも
// 併せて描く（プロファイルの lineLayers で切替）。

import type { BezierPath, Layer, Psd } from 'ag-psd';

import {
  curveToPsdKnots,
  DEFAULT_PSD_PROFILE,
  PSD_LAYER_ORDER,
  type PsdDocumentLayout,
  type PsdProfile,
  type PsdRasterPlacement,
  type PsdVectorElement,
  type RectPx,
} from '@/export/psdLayout';
import { createCanvas, whitePlateCanvas } from '@/export/raster';
import { curvePathData } from '@/utils/curve';

/** 絵柄の画素の出どころ。台座の絵柄はレイアウトに配置があるときだけ使う。 */
export interface PsdSources {
  figure: ImageBitmap;
  baseArtwork?: ImageBitmap | null;
}

/** 絵柄・白版のどちらをレイヤとして書き出すか（export/settings の共通設定から渡す）。 */
export interface PsdRasterOptions {
  includeArtwork: boolean;
  includeWhitePlate: boolean;
  /** 白版を塗る色（#rrggbb）。 */
  whitePlateColor: string;
}

/** 生成した PSD 1 ファイル。 */
export interface PsdFile {
  part: PsdDocumentLayout['part'];
  bytes: Uint8Array;
}

/** 位置付きのレイヤ画像（キャンバス上の左上 px と、その範囲だけの canvas）。 */
interface PlacedCanvas {
  left: number;
  top: number;
  canvas: HTMLCanvasElement;
}

/**
 * ラスタの描画先（整数 px の範囲）。台座の絵柄は実数の矩形で来るので外側へ丸めて包む。
 * 各レイヤを文書全体の大きさで持つと 3000px 級で数百 MB に達するため、内容の範囲だけ確保する。
 */
function rasterBounds(rasters: readonly PsdRasterPlacement[]): RectPx | null {
  if (rasters.length === 0) {
    return null;
  }
  const left = Math.floor(Math.min(...rasters.map((r) => r.rect.x)));
  const top = Math.floor(Math.min(...rasters.map((r) => r.rect.y)));
  const right = Math.ceil(Math.max(...rasters.map((r) => r.rect.x + r.rect.width)));
  const bottom = Math.ceil(Math.max(...rasters.map((r) => r.rect.y + r.rect.height)));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * 1 枚の絵柄を、その配置矩形ぶんの canvas へ描く。
 * フィギュアは配置が整数・原寸なので 1:1 で写り（リサンプルなし）、台座の絵柄だけが
 * フィギュアの解像度へ拡縮される。
 */
function drawSource(bitmap: ImageBitmap, raster: PsdRasterPlacement): PlacedCanvas {
  const left = Math.round(raster.rect.x);
  const top = Math.round(raster.rect.y);
  const width = Math.round(raster.rect.x + raster.rect.width) - left;
  const height = Math.round(raster.rect.y + raster.rect.height) - top;
  const [canvas, ctx] = createCanvas(width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);
  return { left, top, canvas };
}

/** 絵柄から白版（不透明領域の塗り）を起こす。配置は絵柄と同じ。 */
function whitePlateOf(source: PlacedCanvas, alphaThreshold: number, color: string): PlacedCanvas {
  return { ...source, canvas: whitePlateCanvas(source.canvas, alphaThreshold, color) };
}

/** 複数の描画済み canvas を、それらを包む 1 枚へまとめる（後のものが前面）。 */
function merge(parts: readonly PlacedCanvas[], bounds: RectPx): PlacedCanvas {
  const [canvas, ctx] = createCanvas(bounds.width, bounds.height);
  for (const part of parts) {
    ctx.drawImage(part.canvas, part.left - bounds.x, part.top - bounds.y);
  }
  return { left: bounds.x, top: bounds.y, canvas };
}

/** 線要素をその外接範囲だけの canvas へ描く（線レイヤ用）。 */
function strokeVector(vector: PsdVectorElement, strokeWidthPx: number): PlacedCanvas {
  const points = vector.subpaths.flatMap((curve) => [
    curve.start,
    ...curve.segments.flatMap((s) => [s.c1, s.c2, s.end]),
  ]);
  const pad = Math.ceil(strokeWidthPx) + 1;
  const left = Math.floor(Math.min(...points.map((p) => p.x))) - pad;
  const top = Math.floor(Math.min(...points.map((p) => p.y))) - pad;
  const right = Math.ceil(Math.max(...points.map((p) => p.x))) + pad;
  const bottom = Math.ceil(Math.max(...points.map((p) => p.y))) + pad;

  const [canvas, ctx] = createCanvas(right - left, bottom - top);
  ctx.translate(-left, -top);
  ctx.strokeStyle = vector.color;
  ctx.lineWidth = strokeWidthPx;
  ctx.lineJoin = 'round';
  for (const curve of vector.subpaths) {
    ctx.stroke(new Path2D(curvePathData(curve)));
  }
  return { left, top, canvas };
}

/** 線要素を Photoshop の保存パス（複数サブパスは 1 つのパスへ合成）へ変換する。 */
function vectorPaths(vector: PsdVectorElement): BezierPath[] {
  return vector.subpaths.map((curve) => ({
    open: false,
    operation: 'combine',
    fillRule: 'non-zero',
    knots: curveToPsdKnots(curve),
  }));
}

/** レイアウト 1 つぶんの PSD を組み立てる。 */
function buildPsd(
  layout: PsdDocumentLayout,
  sources: PsdSources,
  profile: PsdProfile,
  rasterOptions: PsdRasterOptions,
): Psd {
  const layers = new Map<string, PlacedCanvas>();

  // 絵柄・白版：フィギュア／台座の絵柄を 1 枚ずつ描き、それぞれのしきい値で白版を起こしてから
  // 1 レイヤへまとめる（しきい値が絵柄ごとに異なるため、合成後には白版を作れない）。
  const placed = layout.rasters.flatMap((raster) => {
    const bitmap = raster.source === 'figure' ? sources.figure : sources.baseArtwork;
    if (!bitmap) {
      return [];
    }
    const artwork = drawSource(bitmap, raster);
    // 白版は書き出さないときは起こさない（全画素の走査を省く）。
    const white = rasterOptions.includeWhitePlate
      ? whitePlateOf(artwork, raster.alphaThreshold, rasterOptions.whitePlateColor)
      : artwork;
    return [{ artwork, white }];
  });
  const bounds = rasterBounds(layout.rasters);
  if (bounds && placed.length > 0) {
    if (rasterOptions.includeArtwork) {
      layers.set(
        'artwork',
        merge(
          placed.map((p) => p.artwork),
          bounds,
        ),
      );
    }
    if (rasterOptions.includeWhitePlate) {
      layers.set(
        'whitePlate',
        merge(
          placed.map((p) => p.white),
          bounds,
        ),
      );
    }
  }

  if (profile.lineLayers) {
    for (const vector of layout.vectors) {
      layers.set(vector.kind, strokeVector(vector, layout.strokeWidthPx));
    }
  }

  // ag-psd の children は先頭が最背面。
  const children: Layer[] = PSD_LAYER_ORDER.flatMap((kind) => {
    const layer = layers.get(kind);
    return layer
      ? [{ name: profile.names[kind], left: layer.left, top: layer.top, canvas: layer.canvas }]
      : [];
  });

  // 統合画像：PSD のレイヤを解釈しない閲覧ソフト（プレビュー・入稿チェッカー等）が表示に使う。
  // 省くと、それらでは真っ白に見えてしまう。
  const [composite, compositeCtx] = createCanvas(layout.width, layout.height);
  for (const child of children) {
    if (child.canvas) {
      compositeCtx.drawImage(child.canvas, child.left ?? 0, child.top ?? 0);
    }
  }

  return {
    width: layout.width,
    height: layout.height,
    canvas: composite,
    children,
    imageResources: {
      // 実寸（mm）が Photoshop の画像解像度ダイアログでそのまま読めるよう解像度を書き込む。
      resolutionInfo: {
        horizontalResolution: layout.dpi,
        horizontalResolutionUnit: 'PPI',
        widthUnit: 'Centimeters',
        verticalResolution: layout.dpi,
        verticalResolutionUnit: 'PPI',
        heightUnit: 'Centimeters',
      },
      savedPaths: layout.vectors.map((vector) => ({
        name: profile.names[vector.kind],
        paths: vectorPaths(vector),
      })),
    },
  };
}

/** レイアウト一式から PSD ファイル群を生成する（別ファイル指定なら 2 つ）。 */
export async function generatePsdFiles(
  layouts: readonly PsdDocumentLayout[],
  sources: PsdSources,
  rasterOptions: PsdRasterOptions,
  profile: PsdProfile = DEFAULT_PSD_PROFILE,
): Promise<PsdFile[]> {
  const { writePsd } = await import('ag-psd');
  return layouts.map((layout) => ({
    part: layout.part,
    bytes: new Uint8Array(
      writePsd(buildPsd(layout, sources, profile, rasterOptions), { generateThumbnail: true }),
    ),
  }));
}
