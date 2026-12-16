// 共通設定からの成果物ファイル生成（DOM 依存のアダプタ層）。
//
// SVG / .ai / .psd の生成器はそれぞれ「すでに用意された画素（data URL / PNG / ImageBitmap）」を
// 受け取るだけにしてある。共通設定（export/settings）を見て、どの範囲（台座の分割）に、
// どのラスタ（絵柄・白版）を渡すかを決めるのはこのモジュールの役目。形式ごとの差は
// 「ラスタの受け渡し方」と「生成器の呼び分け」だけに閉じ込め、設定の解釈は 1 箇所にする。

import { generateAi, type EmbeddedPng } from '@/export/ai';
import { generatePsdFiles } from '@/export/psd';
import { buildPsdLayouts } from '@/export/psdLayout';
import {
  bitmapToPngBytes,
  bitmapToPngDataUrl,
  canvasToPngBytes,
  whitePlateCanvas,
} from '@/export/raster';
import {
  EXPORT_EXTENSIONS,
  exportParts,
  type ExportPart,
  type ExportRasters,
  type ExportSettings,
} from '@/export/settings';
import { generateSvg } from '@/export/svg';
import type { AnalysisResult } from '@/model/types';

/** 絵柄の画素の出どころ。 */
export interface ExportSources {
  /** フィギュアの入力画像。 */
  figure: ImageBitmap;
  /** フィギュアの不透明判定しきい値（パラメータのアルファ閾値）。白版の範囲を決める。 */
  figureAlphaThreshold: number;
  /** 台座の絵柄（任意形状 PNG）。解析結果に配置があるときだけ使う。 */
  baseArtwork: ImageBitmap | null;
}

/** 生成した 1 ファイル。 */
export interface ExportedFile {
  part: ExportPart;
  extension: string;
  blob: Blob;
}

/** ラスタ 1 枚を、形式に合わせた受け渡し方へ変換する関数の組。 */
interface RasterEncoder<T> {
  artwork: (bitmap: ImageBitmap) => Promise<T> | T;
  whitePlate: (canvas: HTMLCanvasElement) => Promise<T> | T;
}

const DATA_URL_ENCODER: RasterEncoder<string> = {
  artwork: (bitmap) => bitmapToPngDataUrl(bitmap),
  whitePlate: (canvas) => canvas.toDataURL('image/png'),
};

const PNG_ENCODER: RasterEncoder<EmbeddedPng> = {
  artwork: async (bitmap) => ({ bytes: await bitmapToPngBytes(bitmap) }),
  whitePlate: async (canvas) => ({ bytes: await canvasToPngBytes(canvas) }),
};

/**
 * 設定に従って、埋め込むラスタ（フィギュア・台座の絵柄とそれぞれの白版）を用意する。
 * 台座の絵柄は解析結果に配置があるとき（任意形状 PNG・印刷 ON）だけ含める。
 * 分割の有無に依らず両方を用意し、各範囲に配置先があるものだけを生成器が使う。
 */
async function prepareRasters<T>(
  result: AnalysisResult,
  sources: ExportSources,
  settings: ExportSettings,
  encoder: RasterEncoder<T>,
): Promise<ExportRasters<T>> {
  const baseArtwork = result.base?.footprint.artwork;
  const baseBitmap = baseArtwork ? sources.baseArtwork : null;
  const rasters: ExportRasters<T> = {};

  if (settings.includeArtwork) {
    rasters.artwork = {
      figure: await encoder.artwork(sources.figure),
      ...(baseBitmap ? { base: await encoder.artwork(baseBitmap) } : {}),
    };
  }
  if (settings.includeWhitePlate) {
    const plate = (bitmap: ImageBitmap, threshold: number) =>
      encoder.whitePlate(whitePlateCanvas(bitmap, threshold, settings.whitePlateColor));
    rasters.whitePlate = {
      figure: await plate(sources.figure, sources.figureAlphaThreshold),
      ...(baseBitmap && baseArtwork
        ? { base: await plate(baseBitmap, baseArtwork.alphaThreshold) }
        : {}),
    };
  }
  return rasters;
}

/**
 * 共通設定に従って成果物ファイルを生成する。台座を別ファイルにする指定（かつ台座がある）
 * なら figure / base の 2 ファイル、そうでなければ 1 ファイルを返す。
 */
export async function generateExportFiles(
  result: AnalysisResult,
  sources: ExportSources,
  settings: ExportSettings,
): Promise<ExportedFile[]> {
  const parts = exportParts(result, settings.separateBase);
  const extension = EXPORT_EXTENSIONS[settings.format];

  switch (settings.format) {
    case 'svg': {
      const rasters = await prepareRasters(result, sources, settings, DATA_URL_ENCODER);
      return parts.map((part) => ({
        part,
        extension,
        blob: new Blob([generateSvg(result, { part, rasters })], { type: 'image/svg+xml' }),
      }));
    }
    case 'ai': {
      const rasters = await prepareRasters(result, sources, settings, PNG_ENCODER);
      const files: ExportedFile[] = [];
      for (const part of parts) {
        const bytes = await generateAi(result, { part, rasters });
        // .ai の中身は PDF なので MIME も PDF とする（保存名の拡張子が .ai であることが本質）。
        files.push({
          part,
          extension,
          blob: new Blob([bytes as BlobPart], { type: 'application/pdf' }),
        });
      }
      return files;
    }
    case 'psd': {
      // PSD は絵柄を文書の解像度へ自前で描き、白版もレイヤごとに起こすため、
      // ラスタは ImageBitmap のまま渡す。
      const layouts = buildPsdLayouts(result, {
        separateBase: settings.separateBase,
        alphaThreshold: sources.figureAlphaThreshold,
        includeRasters: settings.includeArtwork || settings.includeWhitePlate,
      });
      const files = await generatePsdFiles(
        layouts,
        { figure: sources.figure, baseArtwork: sources.baseArtwork },
        {
          includeArtwork: settings.includeArtwork,
          includeWhitePlate: settings.includeWhitePlate,
          whitePlateColor: settings.whitePlateColor,
        },
      );
      return files.map((file) => ({
        part: file.part,
        extension,
        blob: new Blob([file.bytes as BlobPart], { type: 'image/vnd.adobe.photoshop' }),
      }));
    }
  }
}
