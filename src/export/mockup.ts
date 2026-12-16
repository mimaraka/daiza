// モックアップ画像の生成（DOM 依存のアダプタ層）。
//
// 書き出し（原寸）とダイアログのプレビュー（縮小）は同じ設定・同じ描画経路を通す。
// 経路を分けると、プレビューと実際の出力で構図や余白が食い違うため。プレビューは
// 出力寸法を縦横比を保って縮めるだけなので、構図は書き出し結果と一致する。

import { generateMockup3dPng } from '@/export/mockup3d';
import { renderMockup2dCanvas } from '@/export/mockup2d';
import { fitCanvas } from '@/export/raster';
import {
  mockupOutputSize,
  scaleToMaxEdge,
  type MockupSettings,
  type PixelSize,
} from '@/export/settings';
import type { AnalysisResult, FigureImage } from '@/model/types';

/** モックアップの描画に要る入力一式。 */
export interface MockupSources {
  result: AnalysisResult;
  image: FigureImage;
  alphaThreshold: number;
  thicknessMm: number;
  showBackPlate: boolean;
  backImage: FigureImage | null;
  baseArtwork: ImageBitmap | null;
}

/** 生成したモックアップ。 */
export interface MockupImage {
  dataUrl: string;
  /** 書き出し時の寸法（プレビューで縮めていても、実際に出力される寸法）。 */
  outputSize: PixelSize;
  /** 2D の原寸（リサイズの初期値・縦横比の基準）。3D では null。 */
  natural2d: PixelSize | null;
}

/**
 * 設定に従ってモックアップを生成する。maxEdge を渡すと、出力寸法の縦横比を保ったまま
 * 長辺がそれ以下になるよう縮めて描く（プレビュー用）。
 */
export async function renderMockup(
  sources: MockupSources,
  settings: MockupSettings,
  maxEdge?: number,
): Promise<MockupImage> {
  const shrink = (size: PixelSize) => (maxEdge ? scaleToMaxEdge(size, maxEdge) : size);

  if (settings.kind === '2d') {
    const canvas = renderMockup2dCanvas(sources.result, sources.image, {
      showBase: settings.showBase,
      shadow: settings.shadow,
    });
    const natural2d = { width: canvas.width, height: canvas.height };
    const outputSize = mockupOutputSize(settings, natural2d) ?? natural2d;
    const target = shrink(outputSize);
    const sameAsNatural = target.width === canvas.width && target.height === canvas.height;
    const output = sameAsNatural ? canvas : fitCanvas(canvas, target.width, target.height);
    return { dataUrl: output.toDataURL('image/png'), outputSize, natural2d };
  }

  const outputSize = settings.size3d;
  const target = shrink(outputSize);
  const dataUrl = await generateMockup3dPng(
    sources.result,
    sources.image,
    sources.alphaThreshold,
    sources.thicknessMm,
    sources.showBackPlate,
    sources.backImage,
    sources.baseArtwork,
    target,
  );
  return { dataUrl, outputSize, natural2d: null };
}
