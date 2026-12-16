// 絵柄画像のラスタライズ（DOM 依存のアダプタ層）。
//
// エクスポートに絵柄を埋め込むには元 PNG の画素が要るが、解析用の ImageData は
// Worker へ transfer 済みで手元に残らない（model/pixelStore）。長期保持されているのは
// プレビュー描画用の ImageBitmap だけなので、これを canvas へ描き直して PNG を作る。
//
// canvas は DOM API のため、純粋に保ちたい export/svg・export/ai からは切り離し、
// 「ImageBitmap → PNG バイト列 / data URL」の変換だけをこのモジュールへ隔離する。
// これにより各生成器は「すでに PNG になったもの」を受け取るだけで済む。
//
// 白版（絵柄の不透明領域を指定色で塗ったもの）も画素から起こすため、ここで作る。
// PSD・SVG・.ai が同じ関数を使うことで、どの形式でも白版の範囲が一致する。

import { alphaCutoff } from '@/utils/image';

/**
 * ImageBitmap を 2D canvas へ描き直す。α はそのまま保たれる。
 * maxSize を渡すと長辺がそれ以下になるよう縮小する（表示用の小さな画像向け。既定は原寸）。
 */
function drawToCanvas(bitmap: ImageBitmap, maxSize = Number.POSITIVE_INFINITY): HTMLCanvasElement {
  const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
  const [canvas, ctx] = createCanvas(
    Math.round(bitmap.width * scale),
    Math.round(bitmap.height * scale),
  );
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

  return canvas;
}

/** canvas を新しく作り、2D コンテキストと組で返す。 */
export function createCanvas(
  width: number,
  height: number,
): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('canvas の 2D コンテキストを取得できませんでした。');
  }
  return [canvas, ctx];
}

/** #rrggbb を 0〜255 の RGB 成分へ。 */
export function parseHexColor(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

/**
 * 絵柄の不透明領域（解析と同じ判定：α > しきい値 × 255）を指定色で塗った白版を作る。
 * 中間 α は 2 値化で落ちるので、白版の縁は絵柄の芯に沿う（3D の白版と同じ規則）。
 * source と同じ寸法の canvas を返す。
 */
export function whitePlateCanvas(
  source: HTMLCanvasElement | ImageBitmap,
  alphaThreshold: number,
  color: string,
): HTMLCanvasElement {
  const pixelsCanvas = source instanceof HTMLCanvasElement ? source : drawToCanvas(source);
  const { width, height } = pixelsCanvas;
  const [canvas, ctx] = createCanvas(width, height);
  const sourceCtx = pixelsCanvas.getContext('2d');
  if (!sourceCtx) {
    return canvas;
  }
  const pixels = sourceCtx.getImageData(0, 0, width, height).data;
  const mask = ctx.createImageData(width, height);
  const cutoff = alphaCutoff(alphaThreshold);
  const [r, g, b] = parseHexColor(color);
  for (let i = 3; i < pixels.length; i += 4) {
    if ((pixels[i] ?? 0) > cutoff) {
      mask.data[i - 3] = r;
      mask.data[i - 2] = g;
      mask.data[i - 1] = b;
      mask.data[i] = 255;
    }
  }
  ctx.putImageData(mask, 0, 0);
  return canvas;
}

/** canvas を PNG の Blob へ。toBlob はコールバック API なので Promise へ包む。 */
function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('画像の PNG 変換に失敗しました。'));
      }
    }, 'image/png');
  });
}

/** 絵柄を PNG（α 保持）のバイト列にする。.ai（PDF）への埋め込み用。 */
export async function bitmapToPngBytes(bitmap: ImageBitmap): Promise<Uint8Array> {
  return canvasToPngBytes(drawToCanvas(bitmap));
}

/** canvas を PNG（α 保持）のバイト列にする。 */
export async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await canvasToPngBlob(canvas);
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * 絵柄を PNG の data URL にする。SVG の <image href> 用。
 * maxSize は表示専用（上面図インセット等）で長辺を抑えるときだけ渡す。エクスポートは原寸。
 */
export function bitmapToPngDataUrl(bitmap: ImageBitmap, maxSize?: number): string {
  // SVG は文字列なので data URL が要る。canvas から直接 base64 化できる toDataURL を使う。
  return drawToCanvas(bitmap, maxSize).toDataURL('image/png');
}

/**
 * canvas を指定サイズの透明キャンバスへ、縦横比を保ったまま収めて（contain）中央に置く。
 * 指定の縦横比が内容と違っても絵が歪まないよう、余りは透明の余白にする。
 */
export function fitCanvas(
  source: HTMLCanvasElement,
  width: number,
  height: number,
): HTMLCanvasElement {
  const [canvas, ctx] = createCanvas(Math.round(width), Math.round(height));
  const scale = Math.min(canvas.width / source.width, canvas.height / source.height);
  const drawWidth = source.width * scale;
  const drawHeight = source.height * scale;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    source,
    (canvas.width - drawWidth) / 2,
    (canvas.height - drawHeight) / 2,
    drawWidth,
    drawHeight,
  );
  return canvas;
}
