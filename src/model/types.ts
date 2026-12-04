// ドメイン型定義。
//
// このモジュールは React に依存しない純粋な型のみを持つ。UI・解析・描画・
// エクスポートの各層が共通の語彙で会話できるようにするための「型の辞書」であり、
// ここに実装（関数）は置かない。
//
// 座標系は 2 系統存在する。混同を避けるため、フィールド名の末尾に単位を付す。
//   - ピクセル座標系（`...Pixel` / `pixel`）：画像の左上原点・下方向が +Y。
//   - 実寸座標系（`...Mm` / `mm`）：mm 単位。ピクセル座標を `mmPerPixel` で換算したもの。
//
// 上記 2 系統はいずれも**前面図の 2 次元**（X=左右／Y=上下）であり、画像には現れない
// **奥行方向（前後）** は第 3 の軸として別に扱う。奥行軸は台座の奥行中心を原点、
// **正 = 前（手前）／負 = 後（奥）** とし、`...DepthOffsetMm` 等の名前で表す。薄板の
// フィギュアは奥行方向にはスリットの位置でしか動かないため、この 1 スカラーで足りる。

import type { ClosedCurve } from '@/utils/curve';

/** 2 次元の点。座標系（px / mm）は利用側のフィールド名で区別する。 */
export interface Point {
  x: number;
  y: number;
}

/** 幅・高さの組。 */
export interface Size {
  width: number;
  height: number;
}

/**
 * 外形（輪郭）ポリゴン。ピクセル座標系の頂点列。
 * 将来的に穴あき形状・複数輪郭へ拡張する場合は型を Contour[] へ広げる。
 */
export type Contour = Point[];

/**
 * ブラウザ内でデコード済みの入力画像。
 * プライバシー要件（外部送信禁止）のため、ピクセルデータはメモリ内のみで保持する。
 *
 * 重要：この型は React の state / props に載るため、**巨大な配列を own プロパティに
 * 持つオブジェクト（ImageData 等）を含めてはならない**。Chrome では ImageData の
 * `data`（数千万要素の Uint8ClampedArray）が own プロパティであり、React 19 の
 * dev ビルド（Performance Tracks）が props 変更を performance.measure へシリアライズ
 * する際に全要素を列挙してしまい、3000px 級で数十秒のフリーズと GB 級の GC を
 * 起こすことが実測で確認された。解析用の RGBA ピクセルは React の外
 * （model/pixelStore）で受け渡し、state には描画用の ImageBitmap だけを持たせる。
 */
export interface FigureImage {
  /**
   * 読み込みごとに一意な識別子（読み込み時に採番）。
   * hooks/useAnalysis が「どの画像の解析か」を照合する鍵であり、pixelStore から
   * 解析用ピクセルを引くための鍵でもある。
   */
  id: number;
  /** 元ファイル名。結果表示や SVG のダウンロード名に利用する。 */
  fileName: string;
  /**
   * プレビュー描画用のデコード済みビットマップ（drawImage で Canvas へ描く）。
   * ImageData と違い巨大な own プロパティを持たないため React の state に置ける。
   */
  bitmap: ImageBitmap;
  /** ピクセル寸法。 */
  width: number;
  height: number;
}

/**
 * 台座の footprint（上面図の外形）の種類。
 *
 * 表示のみの切替ではなく**解析パラメータ**であり、成立検査・転倒角・プレビュー・3D・
 * エクスポートのすべてが選ばれた形状に追従する（SPEC「台座形状」）。既定は矩形で、
 * 矩形選択時の挙動は形状拡張前の仕様と完全に一致する。
 */
export type BaseShape =
  | 'rect' // 矩形（既定）：台座幅 × 台座奥行
  | 'roundedRect' // 角丸矩形：台座幅 × 台座奥行 ＋ 角丸半径
  | 'circle' // 円形：台座直径
  | 'ellipse' // 楕円：台座幅（左右径） × 台座奥行（前後径）
  | 'polygon' // 正多角形：台座直径（外接円） ＋ 辺数 ＋ 回転角
  | 'custom'; // 任意形状：SVG は台座幅 × 台座奥行（bbox）、PNG は台座幅（絵柄を一様スケール）

/**
 * 任意形状の SVG パスから読み込んだ台座外形。
 *
 * **バウンディングボックスで正規化**した閉じた折れ線として持ち、footprint 化のときに
 * 台座幅 × 台座奥行へ非等方スケールする（元ファイルの実寸・単位は使わない。SPEC
 * 「正規化とスケール」）。
 */
export interface BaseShapeSvgSource {
  kind: 'svg';
  /** 読み込み元のファイル名（UI 表示用）。 */
  fileName: string;
  /**
   * 正規化済みの閉じた折れ線。x・y とも [-0.5, 0.5]（bbox 中心が原点）で、
   * **y は前（手前）が正**（上面図の規約。SVG の下方向 +Y がそのまま前に対応する）。
   */
  outline: Point[];
  /** ソースのアスペクト比（幅 / 奥行）。読み込み時に台座奥行を自動設定するために使う。 */
  aspectRatio: number;
}

/**
 * 任意形状の PNG（台座の絵柄）。
 *
 * PNG は「形」ではなく**台座に印刷する絵柄**として扱う（SPEC「台座の絵柄」）。外形はフィギュアと
 * 同じ手順（二値化 → 余白オフセット → 隙間埋め → 連結 → 平滑化）で、台座用のカットライン
 * パラメータ（baseAlphaThreshold ほか）から解析のたびに作る。そのため輪郭ではなく画素を
 * 保持する必要があるが、FigureImage と同じ理由で ImageData は state に載せない：解析用 RGBA は
 * model/pixelStore（台座用の口）経由で Worker へ一度だけ転送し、state には描画用の
 * ImageBitmap だけを置く。
 */
export interface BaseShapePngSource {
  kind: 'png';
  fileName: string;
  /**
   * 読み込みごとに一意な識別子。Worker 内の台座画像キャッシュと pixelStore の鍵。
   * フィギュア画像（FigureImage.id）とは独立に採番する。
   */
  imageId: number;
  /** 上面図インセット・3D・エクスポートで絵柄を描くためのデコード済みビットマップ。 */
  bitmap: ImageBitmap;
  /** ピクセル寸法。 */
  width: number;
  height: number;
}

/** 任意形状の台座形状ソース（SVG パス／PNG 絵柄）。 */
export type BaseShapeSource = BaseShapeSvgSource | BaseShapePngSource;

/**
 * 解析（Worker）へ渡す台座形状ソースの参照。
 *
 * SVG は軽い折れ線なのでそのまま、PNG は画素を Worker 内にキャッシュ済みなので id だけを送る
 * （ImageBitmap を毎回構造化クローンしない）。
 */
export type BaseShapeRef =
  { kind: 'svg'; outline: readonly Point[] } | { kind: 'png'; imageId: number };

/**
 * PNG 由来の footprint に印刷する絵柄の配置。
 *
 * 絵柄は footprint と同じ一様スケール（mm/px）で置かれるため、矩形は画像全体（透明余白を含む）を
 * 台座ローカル座標(mm)に置いたもの。上辺 = 後、下辺 = 前（PNG の下方向が前）。
 */
export interface FootprintArtwork {
  /** 画像全体を置く矩形（台座ローカル座標 mm。x = 左端、y = 後端）。 */
  rect: { x: number; y: number; width: number; height: number };
  /** 台座絵柄の実効解像度(DPI)＝ 25.4 / (mm/px)。 */
  dpi: number;
  /**
   * 外形を作るのに使った不透明判定しきい値（baseAlphaThreshold）。白版（3D の印刷レイヤ）を外形と
   * 同じ判定で切り抜くために結果へ持たせる（パラメータを別経路で持ち回らずに済む）。
   */
  alphaThreshold: number;
}

/**
 * 台座 footprint（上面図の外形、実寸 mm）。
 *
 * 座標は**台座ローカル座標**：原点 = footprint のバウンディングボックス中心、x = 右が正、
 * y = **前（手前）が正**（3D シーンの Z 軸に対応する。SPEC「ローカル座標系と配置」）。
 * 配置は 原点 X = 差込口中心 X、原点 Y(=Z) = 台座の奥行原点（前後オフセットの原点）。
 *
 * SPEC「内部表現（パス＋折れ線）」のとおり 2 表現を併せ持つ：曲線パスはプレビュー・
 * エクスポートの曲線出力に、折れ線は成立検査・転倒角・3D 押し出しに使う。これにより
 * 「見た目の曲線」と「計算に使う形」が同一の幾何から導かれ、食い違わない。
 */
export interface Footprint {
  /** どの形状パラメータから作られたか。 */
  shape: BaseShape;
  /** 閉パス（直線＋3 次ベジェ）。 */
  curve: ClosedCurve;
  /** 曲線を許容誤差 0.05mm で平坦化した頂点列。 */
  polyline: Point[];
  /** 折れ線の凸包。支持範囲・転倒角はこれで決まる（非凸の凹みは支持範囲を狭めない）。 */
  hull: Point[];
  /** バウンディングボックスの幅(mm)（＝左右径）。 */
  widthMm: number;
  /** バウンディングボックスの奥行(mm)（＝前後径）。 */
  depthMm: number;
  /**
   * 台座へ印刷する絵柄の配置。PNG（絵柄）由来で「台座に絵柄を印刷する」が ON のときだけ存在する。
   * 描画・エクスポートはこの有無だけで絵柄を描くかを決める。
   */
  artwork?: FootprintArtwork;
}

/**
 * デザインモード。同じソース画像に対する 2 つのレイアウトを切り替える。
 * UI 上のトグルであり、設計状態やエクスポートには含まれない（ADR-0001）。
 */
export type DesignMode = 'baseFigure' | 'keychain';

/**
 * ユーザーが操作する解析パラメータ。
 * これらの変更が「解析 → 状態更新 → 再描画」パイプラインのトリガーになる。
 */
export interface AnalysisParameters {
  /**
   * 不透明領域とみなす α のしきい値。**不透明度の割合**（0〜1）で指定し、**この割合より
   * 大きい α** を持つ画素をアクリル（不透明領域）とみなす（比較は 8bit の α と
   * しきい値×255 で行う。utils/image の alphaCutoff）。0 が SPEC 既定の「α=0 を透明・
   * α>0 をアクリル」と一致する。
   *
   * 上げると、アンチエイリアスや薄いグロー・影といった半透明の縁が不透明領域から外れ、
   * カットラインがより絵柄の芯に沿う。絵柄の高さ(px)（＝スケールの基準）・重心・外形の
   * すべてがこのしきい値に依存するため、解析全体を左右するパラメータである。
   * 1（＝α 255 でも「より大きい」を満たさない）は全画素が透明になり解析不能なため、
   * 上限は 1 未満に取る（model/state の制約）。
   */
  alphaThreshold: number;
  /**
   * フィギュア高さ(mm)。**接地面（台座の底面）からカットライン（絵柄＋余白）の上端まで**の
   * 全高。ルーラーの Y 原点が接地面なので、カットライン上端の目盛りがそのままこの値になる
   * （SPEC「フィギュア高さ」）。スケール(mm/px)は、この全高から絵柄の外側の高さ
   * （カットライン余白×2＋持ち上げ量＋板厚）を差し引いた「絵柄の高さ(mm)」を、絵柄の
   * 高さ(px) で割って求める（analysis/scale の computeMmPerPixel）。画像高さではなく
   * 絵柄の高さを基準にすることで、PNG の透明余白の量で実寸が変わらないようにしている。
   */
  figureHeightMm: number;
  /** アクリル板の板厚(mm)。差込口の奥行・SVG 生成に影響する。 */
  thicknessMm: number;
  /**
   * カットライン余白(mm, 0〜10 程度)。実際のアクリルフィギュアは絵柄（不透明領域）の
   * 外側に余白を取ってカットするため、不透明境界そのものではなく、この余白ぶん外側へ
   * オフセットした線をアクリル外形（カットライン）とする。重心・台座計算・外形描画・
   * SVG はすべてこのカットラインを基準にする。
   */
  cutLineMarginMm: number;
  /**
   * カットライン平滑化の強さ（0=無効。大きいほど滑らか）。不透明境界は画素段差で
   * 細かく波打つため、余白オフセット後に角を丸めて滑らかなカットラインに整える。
   * 値は平滑化の反復回数として解釈する（analysis/contour の Chaikin 反復数）。
   */
  cutLineSmoothing: number;
  /**
   * 隙間埋め閾値(mm, 0=無効)。カットライン同士の隙間がこの値より狭いと、そこに残る
   * アクリルが細くなりカット時・使用時に破損しやすい。そこで幅がこの閾値未満の隙間を
   * アクリルで充填する（分離パーツ間の隙間にも、同一パーツ内のくびれにも働く）。
   * 実装は半径 = 閾値/2 の円板によるモルフォロジカルクロージング（膨張→収縮）で、
   * 「半径 r の円板が入り込めない隙間」だけが円弧でなめらかに埋まる
   * （analysis/distance の closeMask を analysis/contour の cutlineFromMask が使用）。
   * 充填は差込部の首部を合流させた後のマスクに対して行うため、首部の側面とフィギュア
   * 外形の間にできる狭い隙間も対象になる（SPEC「隙間埋めと差込部の整合」）。
   */
  gapFillThresholdMm: number;
  /**
   * 分離した複数パーツを連結する際の最小幅(mm)。不透明領域が余白を足しても結合しない
   * 複数パーツに分かれる場合、凸包で緩く包むのではなく各パーツの輪郭に沿わせたまま
   * 細い連結部（ブリッジ）で 1 枚のアクリルにまとめる。連結部が細すぎるとアクリルの
   * 耐久性が落ちるため、連結部の幅がこの値を下回らないようにする。単一パーツ画像では
   * 連結が発生しないため影響しない（analysis/contour の cutlineFromMask が使用）。
   */
  minBridgeWidthMm: number;
  /** 差込口幅(mm)。差込部のうち台座スリットへ挿す「ツメ」の幅にあたる。 */
  slotWidthMm: number;
  /**
   * 差込口オフセット(mm)。差込口は基本的に重心の真下（重心X）へ置くが、左右方向の
   * 微調整のためにこの値ぶんずらす。正で右、負で左（差込口中心X = 重心X + オフセット）。
   * 初期値 0。
   */
  slotOffsetMm: number;
  /**
   * 差込口の前後オフセット(mm)。台座の奥行中心を原点とした奥行方向（正=前／負=後）の
   * スリット位置。0 で台座の奥行中心にスリットが来る。薄板は差し込まれた面がそのまま
   * 重心の奥行位置になるため、この値が前後の転倒角（analysis/stability）を左右する。
   *
   * スリット（幅 = 板厚）が台座からはみ出す指定（板厚/2 + |オフセット| > 台座奥行/2）は
   * 台座計算不可とする（analysis/base）。初期値 0。
   */
  slotDepthOffsetMm: number;
  /**
   * 首部幅(mm)。差込部は「首部（板と台座の間を埋める矩形）」と「ツメ（スリットへ挿す矩形）」
   * の 2 段構成で、首部はツメより広い。その差分の肩（ショルダー）が台座上面に乗ることで
   * 挿入深さがツメ深さ（板厚）で止まるため、必ず 差込口幅 + 2×最小ショルダー幅 以上に保つ
   * （model/state の minNeckWidthMm / normalizeParameters が不変条件として強制する）。
   */
  neckWidthMm: number;
  /**
   * アクリル板の持ち上げ量(mm, 0〜50 程度)。台座上面 Y = カットライン最下端 Y + この値。
   * 0 で板の下端が台座上面にちょうど接し、増やすほど板が浮く（隙間は首部が埋める）。
   * 板本体が台座へ潜り込まないための不変条件（板の最下端 ≦ 台座上面）の調整代でもある。
   */
  plateLiftMm: number;
  /**
   * 台座幅(mm)。ユーザーが指定した値が**そのまま台座の実寸の幅**になる（左右へ 2 倍しない）。
   * 台座は差込口中心を軸に左右対称へ置くため、支持範囲は差込口中心 ± 台座幅/2。
   * 指定幅が支持に足りない（重心が支持範囲外）場合は台座計算不可とする。安定の余裕度は
   * 幅を増やしたときに転倒角がどれだけ増えるかで判断する（結果パネルの転倒角(左)／(右)）。
   */
  baseWidthMm: number;
  /**
   * 台座奥行(mm)。台座幅と同じく**ユーザー指定値がそのまま実寸の奥行**になる（自動算出しない）。
   * 前面図には現れない上面図の寸法で、スリット（幅 = 板厚）を内包する必要がある。前後方向の
   * 倒れにくさは転倒角(前)／(後) で判断する（結果パネル）。
   *
   * 円形・正多角形では使わない（台座直径から決まる）。楕円では前後径、任意形状（SVG）では
   * footprint のバウンディングボックスの奥行として働く。任意形状（PNG 絵柄）では絵柄を歪めない
   * よう一様スケールするため使わない（奥行は台座幅と絵柄のアスペクト比から決まる）。
   */
  baseDepthMm: number;
  /** 台座 footprint の種類。既定は矩形（従来挙動）。 */
  baseShape: BaseShape;
  /**
   * 角丸矩形の四隅の丸め半径(mm)。0 で矩形と一致する。上限 min(台座幅, 台座奥行)/2 は
   * model/state の normalizeParameters が常にクランプする（台座幅・奥行の変更で上限を
   * 割った場合も同様）。上限に達すると短辺側が半円になる（スタジアム形）。
   */
  baseCornerRadiusMm: number;
  /**
   * 円形・正多角形で用いる直径(mm)。円形では footprint の直径そのもの、正多角形では
   * **外接円の直径**（結果パネルの台座幅・奥行には bbox 実寸が出るため、辺数・回転角に
   * よってはこの値より小さくなる）。
   */
  baseDiameterMm: number;
  /** 正多角形の辺数（3〜12 の整数。normalizeParameters が丸める）。 */
  basePolygonSides: number;
  /**
   * 正多角形の回転角(度、−180〜180)。0° で前（手前）側に 1 辺が正対する。正の向きは
   * 方位角（右 0° → 前 90°）と同じ。
   */
  basePolygonRotationDeg: number;
  /**
   * 台座 PNG（任意形状）の不透明判定しきい値。フィギュアの alphaThreshold と同じ意味だが、
   * 台座の絵柄に対して独立に設定する（以下 base* のカットライン系パラメータも同様）。
   */
  baseAlphaThreshold: number;
  /** 台座 PNG のカットライン余白(mm)。絵柄の外側へこの値ぶんオフセットした線が台座の外形。 */
  baseCutLineMarginMm: number;
  /** 台座 PNG のカットライン平滑化（Chaikin 反復回数）。 */
  baseCutLineSmoothing: number;
  /** 台座 PNG の隙間埋め閾値(mm, 0=無効)。 */
  baseGapFillThresholdMm: number;
  /** 台座 PNG で分離パーツを連結する連結部の最小幅(mm)。 */
  baseMinBridgeWidthMm: number;
  /**
   * 台座 PNG の絵柄を台座へ印刷するか。OFF なら PNG は外形（シルエット＋余白）の決定にだけ使い、
   * 上面図・3D・エクスポートに絵柄を描かない。
   */
  basePrintArtwork: boolean;
  /**
   * 3D プレビューで背後のアクリル板（バックプレート）を表示するか。視覚確認用の
   * 表示パラメータであり、解析・転倒角・エクスポートには影響しない。
   */
  showBackPlate: boolean;
  /**
   * デザインモード。既定は台座設計（baseFigure）。
   * keychain に切り替えると、首・ツメ・台座の解析をスキップし、
   * カットライン上部にリング穴を開けて重心が穴の真下にくるよう回転する。
   */
  designMode: DesignMode;
  /**
   * キーホルダー穴の直径(mm)。既定 4 mm、1–10 mm で 0.5 mm 刻み。
   */
  keychainHoleDiameterMm: number;
  /**
   * キーホルダー穴の上端からの余裕(mm)。
   * 0 のとき穴縁がカットラインから最低限の余裕(1.5 mm)を保った最も高い位置に置かれ、
   * 正の値ほど下へずれて穴周りの素材を厚くする。
   */
  keychainHolePaddingMm: number;
  /**
   * キーホルダー穴の水平オフセット(mm)。
   * 0 のとき穴中心は重心 X 上。正で右、負で左へずれる。
   */
  keychainHoleOffsetXMm: number;
}

/** 重心解析の結果。 */
export interface Centroid {
  /** ピクセル座標系の重心（オーバーレイ描画用）。 */
  pixel: Point;
  /** 実寸(mm)座標系の重心（結果表示用）。 */
  mm: Point;
  /**
   * カットラインが囲む領域の面積(px²)。均一密度とみなした重心計算の 0 次モーメント
   * （＝面積）に相当し、密度マップ等の将来拡張の起点になる。
   */
  pixelCount: number;
}

/** 差込部を構成する軸平行矩形（ピクセル座標系、左上原点）。 */
export interface SlotRect {
  xPixel: number;
  yPixel: number;
  widthPixel: number;
  heightPixel: number;
}

/**
 * 差込部の配置結果。
 *
 * 差込部は幅の異なる 2 矩形から成る（SPEC「差込部の構造」）：
 *   首部 … 幅 = 首部幅。カットライン下端〜台座上面。板と台座の隙間を埋める。
 *   ツメ … 幅 = 差込口幅（首部より狭い）。台座上面から板厚ぶん下へ挿さる。
 * 幅の差でできる肩が台座上面に乗り、挿入深さがツメ深さで止まる。
 *
 * 現状は単一の差込部を前提とするが、将来の複数差込口対応を見据え、台座計算とは
 * 独立した 1 単位として表現する。
 */
export interface SlotResult {
  /** 差込部中心の X（ピクセル）。重心X + 差込口オフセットで決まる。首部・ツメ共通の軸。 */
  centerXPixel: number;
  /** 実寸換算した中心 X（mm）。 */
  centerXMm: number;
  /**
   * 台座上面 Y（ピクセル）＝首部下端＝ツメ上端。カットライン最下端 + 持ち上げ量。
   * 板本体はこの線より上、下へ出てよいのはツメだけ（SPEC「アクリル板と台座の上下関係」）。
   */
  baseTopYPixel: number;
  /** 首部の矩形（ピクセル）。上端はカットラインと重なり、下端は台座上面に一致する。 */
  neck: SlotRect;
  /** ツメの矩形（ピクセル）。台座上面から板厚ぶん下へ伸びる。 */
  tab: SlotRect;
  /** 差込口幅（＝ツメ幅、mm）。 */
  widthMm: number;
  /** 首部幅(mm)。 */
  neckWidthMm: number;
  /** ツメ深さ(mm)。板厚と同じで、台座を貫通しない（≦ 台座奥行）。 */
  tabDepthMm: number;
  /**
   * スリットの奥行位置(mm)。台座の奥行中心を原点とし、正=前／負=後
   * （AnalysisParameters.slotDepthOffsetMm をそのまま保持）。上面図でのスリット中心であり、
   * 薄板の重心の奥行位置でもある（前後の転倒角の基準）。
   */
  depthOffsetMm: number;
}

/**
 * 台座サイズの計算結果。
 *
 * 台座の寸法はユーザー指定値をそのまま実寸として用い、その指定で成立するかを 2 つの検査
 * （スリットの内包・重心の支持）で判定する（SPEC「台座サイズの検査」）。形状は footprint が
 * 一元的に表し、矩形はその特殊形。
 */
export interface BaseResult {
  /** 台座形状（footprint.shape と同じ。結果表示のために保持する）。 */
  shape: BaseShape;
  /** 台座 footprint（上面図の外形。ローカル座標 mm）。プレビュー・3D・エクスポートが従う。 */
  footprint: Footprint;
  /** 台座幅(mm)。footprint のバウンディングボックス幅（矩形ならユーザー指定値そのもの）。 */
  widthMm: number;
  /**
   * 台座奥行(mm)。footprint のバウンディングボックス奥行。
   * スリット（幅 = 板厚、位置 = slot.depthOffsetMm）を内包することは computeBase が検査済み。
   */
  depthMm: number;
  /**
   * 台座上面 Y（実寸 mm 座標系）。カットライン最下端 + 持ち上げ量。
   * 支持範囲・重心高さ（転倒角・奥行）の基準線であり、SlotResult.baseTopYPixel と同一の線。
   */
  topYMm: number;
  /** 支持範囲の左端 X（実寸 mm 座標系）＝ 差込口中心 + footprint 凸包の左端。 */
  supportLeftMm: number;
  /** 支持範囲の右端 X（実寸 mm 座標系）。 */
  supportRightMm: number;
}

/**
 * 転倒シミュレーションの結果。
 *
 * いずれも θ = atan(支持端距離 / 重心高さ)。支持端距離は footprint 凸包の**支持関数**で
 * 定める（SPEC「footprint への一般化」）ため、矩形以外の形状でも同じ定義で計算できる。
 * 矩形では従来式（左右は台座幅、前後は台座奥行と前後オフセット）と厳密に一致する。
 */
export interface StabilityResult {
  /**
   * 台座上面（接地面）から測った重心の高さ(mm)。転倒角の分母であり、方向によらず一定。
   * 3D の傾け（任意方位の転倒角）が同じ式を再導出せずに済むよう、結果として持たせる。
   */
  centroidHeightMm: number;
  /** 左方向へ倒れる際の転倒角(度)。 */
  tippingAngleLeftDeg: number;
  /** 右方向へ倒れる際の転倒角(度)。 */
  tippingAngleRightDeg: number;
  /** 前方向へ倒れる際の転倒角(度)。 */
  tippingAngleFrontDeg: number;
  /** 後方向へ倒れる際の転倒角(度)。 */
  tippingAngleBackDeg: number;
  /**
   * 全方位で最小の転倒角(度)＝最も倒れやすい方向の余裕。非対称な footprint（正多角形・
   * 任意形状）では最悪方向が斜めになり得るため、左右前後の 4 方向だけでは見落とす。
   * 対称形（矩形・円・楕円）では 4 方向の最小と一致する。
   */
  tippingAngleMinDeg: number;
  /**
   * 最小転倒角の方位角(度、0〜360)。**右 0°・前 90°・左 180°・後 270°**（SPEC）。
   * その方向へ倒すときの支点は、凸包を法線方向に支える辺（最近傍辺）になる。
   */
  worstAzimuthDeg: number;
}

/**
 * キーホルダーモードの解析結果。
 * 穴位置・回転角・回転後の重心を保持し、SVG エクスポートや 3D プレビューが参照する。
 */
export interface KeychainResult {
  /** リング穴中心（ピクセル座標）。 */
  holeCenterPixel: Point;
  /** リング穴中心（実寸 mm 座標）。 */
  holeCenterMm: Point;
  /** リング穴半径(mm)。 */
  holeRadiusMm: number;
  /** 回転角(度)。重心が穴の真下に来るようカットラインを回転した量。 */
  rotationDeg: number;
  /** 回転後の重心（ピクセル座標）。プレビュー描画用。 */
  rotatedCentroidPixel: Point;
  /** 回転後の重心（実寸 mm 座標）。 */
  rotatedCentroidMm: Point;
  /** 上端パッドを付加・回転済みのカットライン。 */
  rotatedContour: Contour;
}

/**
 * 1 回の解析で確定する結果一式。
 * オーバーレイ描画・結果表示・SVG エクスポートは、この単一オブジェクトを入力とする。
 */
export interface AnalysisResult {
  /** 画像のピクセル寸法。 */
  imageSize: Size;
  /** 実寸(mm)寸法。 */
  physicalSize: Size;
  /** スケール換算係数（mm/px）。 */
  mmPerPixel: number;
  /**
   * 絵柄画像の実効解像度(DPI)＝ 25.4 / mmPerPixel。実寸に対して画素密度が足りているか
   * （印刷に耐えるか）の判断材料として表示する。
   */
  dpi: number;
  /** 外形（輪郭）ポリゴン。 */
  contour: Contour;
  centroid: Centroid;
  /** 差込部・台座・転倒角。baseFigure モードでのみ存在する。 */
  slot?: SlotResult;
  base?: BaseResult;
  stability?: StabilityResult;
  /** キーホルダーモードの結果。keychain モードでのみ存在する。 */
  keychain?: KeychainResult;
}

/**
 * 解析が失敗し得る種別。UI 側でメッセージへマッピングするために列挙で持つ。
 * 例外でクラッシュさせず、これらを state に載せて表示する。
 */
export type AnalysisErrorKind =
  | 'imageLoadFailed' // PNG 読み込み失敗
  | 'unsupportedImage' // 非対応画像（RGBA でない等）
  | 'transparentImage' // 全透明でアクリル領域が存在しない
  | 'scaleCalculationFailed' // スケール計算不可（フィギュア高さが接地面までのオフセット以下）
  | 'slotPlacementFailed' // 差込口が配置不可
  | 'holePlacementFailed' // キーホルダー穴が配置不可（縁までの余裕不足等）
  | 'baseCalculationFailed' // 台座計算不可（重心が支持範囲外・スリットが台座の縁を割る等）
  | 'baseShapeFailed' // 台座形状が利用できない（任意形状のソース未読込・読込失敗・寸法不正）
  | 'baseShapeUnsupported' // 台座形状ソースのファイル形式が非対応
  | 'baseShapeDecodeFailed' // 台座形状ソースのデコード失敗
  | 'baseShapeEmptyPng' // PNG シルエットから輪郭が抽出できない
  | 'baseShapeEmptySvg' // SVG から輪郭が抽出できない
  | 'baseScaleFailed' // 台座 PNG のスケール計算不可（台座幅がカットライン余白×2 以下）
  | 'unexpectedError'; // 想定外の例外（バグ等）の受け皿。クラッシュさせず表示する

/** UI へ提示するためのエラー情報。メッセージ文字列は UI 層の翻訳テーブルへ委ねる。 */
export interface AnalysisError {
  kind: AnalysisErrorKind;
}
