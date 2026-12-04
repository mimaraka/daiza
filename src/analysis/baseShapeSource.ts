// 台座形状ソース（任意形状）の読み込み：SVG パス → 正規化済みの閉じた折れ線、PNG → 台座の絵柄。
//
// SPEC「台座形状ソース（任意形状）」「台座の絵柄」に対応する。imageLoader と同じく「入力の受け口」
// であり、ブラウザ API（createImageBitmap / Canvas / SVG DOM）に依存する。
//
// PNG は形ではなく**絵柄**として扱う：外形はフィギュアと同じカットライン手順を台座用パラメータで
// 解析のたびに起こす（analysis/baseCutline）ため、ここでは輪郭を抽出せず、解析用 RGBA を
// pixelStore へ預けて描画用ビットマップを返すだけにする。
//
// プライバシー要件（SPEC）：読み込みはブラウザ内で完結し、外部へ送信しない。
// 失敗は例外で投げず、型付きの AnalysisError（baseShapeFailed）として返す。
//
// SVG の出力（outline）は bbox 正規化した閉じた折れ線（x・y とも ±0.5）。y は SVG の下方向 +Y を
// そのまま採り、上面図の「前（手前）が正」に対応させる。実寸・単位は使わない（台座幅 × 台座奥行へ
// 非等方スケールして footprint にする）。PNG も同じく下方向を前とみなす。

import polygonClipping, { type Ring } from 'polygon-clipping';

import { depositBasePixels } from '@/model/pixelStore';
import type {
  AnalysisError,
  AnalysisErrorKind,
  BaseShapePngSource,
  BaseShapeSource,
  BaseShapeSvgSource,
  Point,
} from '@/model/types';
import { hasVisiblePixels, MIN_ALPHA_THRESHOLD } from '@/utils/image';

/**
 * SVG パスをサンプリングする分割数の目安。
 *
 * 独自のパスパーサは書かず、ブラウザの SVG 実装へ解釈を委ねる（`getTotalLength` /
 * `getPointAtLength`）。分割数は正規化後の折れ線として十分な密度（数百〜千頂点）になるよう取る。
 * サンプル点は元曲線上にあるため、この密度なら偏差は footprint の許容誤差（0.05mm）に収まる。
 */
const SVG_SAMPLE_COUNT = 720;

/**
 * サブパスの切れ目を検出する係数。
 *
 * `getPointAtLength` は描かれた区間の弧長だけを進むため、`M`（moveto）による飛びは長さ 0 で
 * 起きる。したがって等間隔サンプルの連続 2 点がサンプル間隔よりはるかに離れていれば、そこが
 * サブパスの境界である。この性質を使えば `d` 属性を自前で解析せずにサブパスを切り出せる。
 */
const SUBPATH_JUMP_FACTOR = 8;

/** SVG から取り込む図形要素と、その幾何を決める属性（スクリプト・イベント属性は持ち込まない）。 */
const SVG_SHAPES: Record<string, readonly string[]> = {
  path: ['d'],
  rect: ['x', 'y', 'width', 'height', 'rx', 'ry'],
  circle: ['cx', 'cy', 'r'],
  ellipse: ['cx', 'cy', 'rx', 'ry'],
  polygon: ['points'],
};

/** 読み込みの成否。成功なら正規化済みソース、失敗なら型付きエラー。 */
export type BaseShapeSourceResult =
  { ok: true; source: BaseShapeSource } | { ok: false; error: AnalysisError };

type BaseShapeErrorKind = Extract<
  AnalysisErrorKind,
  | 'baseShapeFailed'
  | 'baseShapeUnsupported'
  | 'baseShapeDecodeFailed'
  | 'baseShapeEmptyPng'
  | 'baseShapeEmptySvg'
>;

function fail(kind: BaseShapeErrorKind): BaseShapeSourceResult {
  return { ok: false, error: { kind } };
}

/**
 * 台座形状ソースのファイル（PNG / SVG）を読み込む。
 * 拡張子・MIME で経路を分ける。SVG は最大面積の閉じた外形 1 本だけを採る（穴は無視する。
 * 穴あき台座は将来拡張）。PNG は絵柄として画素を預ける。
 */
export async function loadBaseShapeSource(file: File): Promise<BaseShapeSourceResult> {
  const name = file.name.toLowerCase();
  if (file.type === 'image/svg+xml' || name.endsWith('.svg')) {
    return loadSvgSource(file);
  }
  if (file.type === 'image/png' || name.endsWith('.png')) {
    return loadPngSource(file);
  }
  return fail('baseShapeUnsupported');
}

/** 台座 PNG の読み込みごとに単調増加する id（フィギュア画像とは独立に採番する）。 */
let nextBaseImageId = 0;

/**
 * PNG を台座の絵柄として読み込む。
 *
 * 外形（カットライン）はアルファ閾値・余白などの台座用パラメータに依存するため、ここでは作らない
 * （analysis/baseCutline が解析のたびに作る）。ここで弾くのは α が全画素 0 の完全透明 PNG
 * だけで、しきい値を上げた結果として不透明領域が消えるケースは解析側がエラーにする。
 * 解析用 RGBA は React を経由させず pixelStore へ預け、描画用ビットマップは保持する（close しない）。
 */
async function loadPngSource(file: File): Promise<BaseShapeSourceResult> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return fail('baseShapeDecodeFailed');
  }

  const { width, height } = bitmap;
  const discard = (kind: BaseShapeErrorKind): BaseShapeSourceResult => {
    bitmap.close();
    return fail(kind);
  };
  if (width === 0 || height === 0) {
    return discard('baseShapeDecodeFailed');
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return discard('baseShapeDecodeFailed');
  }
  ctx.drawImage(bitmap, 0, 0);

  let imageData: ImageData;
  try {
    imageData = ctx.getImageData(0, 0, width, height);
  } catch {
    return discard('baseShapeDecodeFailed');
  }

  if (!hasVisiblePixels(imageData, MIN_ALPHA_THRESHOLD)) {
    return discard('baseShapeEmptyPng');
  }

  const imageId = nextBaseImageId++;
  depositBasePixels(imageId, imageData);
  const source: BaseShapePngSource = {
    kind: 'png',
    fileName: file.name,
    imageId,
    bitmap,
    width,
    height,
  };
  return { ok: true, source };
}

/**
 * SVG から外形を取り出す。
 *
 * パスの解釈はブラウザの SVG 実装へ委ねる（SPEC「独自のパスパーサを書かない」）：図形要素を
 * 非表示の SVG へ複製して DOM へ一時挿入し、`getTotalLength` / `getPointAtLength` で折れ線へ
 * サンプリングする。曲線の種類（C / Q / A …）を問わず、正確に元曲線上の点が得られる。
 *
 * 複製時に持ち込むのは幾何属性だけ（SVG_SHAPES）。原本の SVG をそのまま DOM へ挿すと、
 * `<script>` や `onload` 属性が同一オリジンで実行され得るため、必要な属性だけを移し替える。
 * `transform` は非対応（SPEC）。閉じたパスが見つからない・面積 0 のときは失敗として返す。
 */
async function loadSvgSource(file: File): Promise<BaseShapeSourceResult> {
  let text: string;
  try {
    text = await file.text();
  } catch {
    return fail('baseShapeDecodeFailed');
  }

  const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
  if (parsed.getElementsByTagName('parsererror').length > 0) {
    return fail('baseShapeDecodeFailed');
  }

  const svgNs = 'http://www.w3.org/2000/svg';
  const host = document.createElementNS(svgNs, 'svg');
  // 描画には出さないがレイアウトは必要（一部ブラウザは切り離された要素で弧長を返さない）。
  host.setAttribute('width', '0');
  host.setAttribute('height', '0');
  host.setAttribute('aria-hidden', 'true');
  host.style.position = 'absolute';
  host.style.visibility = 'hidden';
  host.style.pointerEvents = 'none';

  const geometry: SVGGeometryElement[] = [];
  for (const [tag, attributes] of Object.entries(SVG_SHAPES)) {
    for (const element of Array.from(parsed.getElementsByTagName(tag))) {
      const clone = document.createElementNS(svgNs, tag);
      for (const attribute of attributes) {
        const value = element.getAttribute(attribute);
        if (value !== null) {
          clone.setAttribute(attribute, value);
        }
      }
      host.appendChild(clone);
      geometry.push(clone as SVGGeometryElement);
    }
  }
  if (geometry.length === 0) {
    return fail('baseShapeEmptySvg');
  }

  document.body.appendChild(host);
  let best: Point[] | null = null;
  try {
    for (const element of geometry) {
      for (const ring of sampleGeometry(element)) {
        if (!best || polygonArea(ring) > polygonArea(best)) {
          best = ring;
        }
      }
    }
  } finally {
    host.remove();
  }

  if (!best) {
    return fail('baseShapeEmptySvg');
  }

  const source = normalizeOutline(removeSelfIntersections(best), file.name);
  return source ? { ok: true, source } : fail('baseShapeEmptySvg');
}

/**
 * 自己交差を含む輪郭を union で単純化し、単純化後の最大面積リングを採る（SPEC「正規化とスケール」）。
 *
 * SVG のパスは 8 の字のように自らと交差し得る。そのまま footprint にすると内包検査（交差数判定）が
 * 破綻するため、polygon-clipping で単純多角形へ正規化する。連続する重複点は union が退化リングと
 * して誤処理する原因になるので事前に落とす。union が破綻した場合は入力をそのまま返す（後段の
 * 面積検査で弾ける）。
 */
function removeSelfIntersections(outline: readonly Point[]): Point[] {
  const points: Point[] = [];
  for (const p of outline) {
    const last = points[points.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) {
      points.push(p);
    }
  }
  if (points.length < 3) {
    return points;
  }

  try {
    const ring: Ring = points.map((p) => [p.x, p.y]);
    const first = ring[0];
    if (first) {
      ring.push([first[0], first[1]]);
    }
    const merged = polygonClipping.union([ring]);
    let best: Point[] | null = null;
    let bestArea = 0;
    for (const polygon of merged) {
      const outer = polygon[0];
      if (!outer) continue;
      const pts = outer.map(([x, y]) => ({ x, y }));
      // union の出力は閉じている（始点＝終点）。閉じた頂点列の規約へ戻す。
      const head = pts[0];
      const tail = pts[pts.length - 1];
      if (pts.length > 1 && head && tail && head.x === tail.x && head.y === tail.y) {
        pts.pop();
      }
      const area = polygonArea(pts);
      if (pts.length >= 3 && area > bestArea) {
        bestArea = area;
        best = pts;
      }
    }
    return best ?? points;
  } catch {
    return points;
  }
}

/**
 * 図形要素を等間隔にサンプリングし、サブパスごとの閉じた折れ線へ切り分ける。
 *
 * `getPointAtLength` は moveto の飛びを長さ 0 で越えるため、連続サンプルの距離がサンプル間隔を
 * 大きく超えた箇所がサブパスの境界になる（SUBPATH_JUMP_FACTOR）。これにより `d` 属性を
 * 解析せずに複数サブパス（穴・複数の島）を分離でき、呼び出し側は最大面積のものを選べる。
 */
function sampleGeometry(element: SVGGeometryElement): Point[][] {
  let total: number;
  try {
    total = element.getTotalLength();
  } catch {
    return [];
  }
  if (!(total > 0)) {
    return [];
  }

  const step = total / SVG_SAMPLE_COUNT;
  const jumpLimit = step * SUBPATH_JUMP_FACTOR;
  const rings: Point[][] = [];
  let current: Point[] = [];
  let previous: Point | null = null;

  for (let i = 0; i <= SVG_SAMPLE_COUNT; i++) {
    let point: DOMPoint;
    try {
      point = element.getPointAtLength(Math.min(i * step, total));
    } catch {
      break;
    }
    const p: Point = { x: point.x, y: point.y };
    if (previous && Math.hypot(p.x - previous.x, p.y - previous.y) > jumpLimit) {
      // サブパスの切れ目。ここまでを 1 本の閉じた輪郭として確定する。
      if (current.length >= 3) rings.push(current);
      current = [];
    }
    current.push(p);
    previous = p;
  }
  if (current.length >= 3) {
    rings.push(current);
  }

  // 閉パスの最終サンプルは始点と重なるため、閉じた頂点列の規約（始点を繰り返さない）へ直す。
  return rings.map((ring) => {
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (ring.length > 1 && first && last && Math.hypot(last.x - first.x, last.y - first.y) < step) {
      ring.pop();
    }
    return ring;
  });
}

/** 閉じた頂点列の符号なし面積（shoelace）。最大サブパスの選択に使う。 */
function polygonArea(points: readonly Point[]): number {
  let area2 = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (!a || !b) continue;
    area2 += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area2) / 2;
}

/**
 * 外形をバウンディングボックスで正規化する（±0.5、bbox 中心が原点）。
 *
 * 元ファイルの実寸・単位は使わない（SPEC）。アスペクト比だけは保持し、読み込み時に台座奥行を
 * 自動設定するのに使う。面積 0（線分に潰れた輪郭）は台座として使えないため null。
 */
function normalizeOutline(outline: readonly Point[], fileName: string): BaseShapeSvgSource | null {
  if (outline.length < 3) {
    return null;
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of outline) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
      return null;
    }
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  const width = maxX - minX;
  const height = maxY - minY;
  if (!(width > 0) || !(height > 0)) {
    return null;
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return {
    kind: 'svg',
    fileName,
    outline: outline.map((p) => ({ x: (p.x - cx) / width, y: (p.y - cy) / height })),
    aspectRatio: width / height,
  };
}
