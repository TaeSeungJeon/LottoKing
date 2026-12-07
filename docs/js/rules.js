/**
 * LottoKing 번호 생성 규칙.
 *
 * 화면·네트워크·저장소를 전혀 모르는 순수 계산만 둔다.
 * 난수는 `randomInt(n)` (0 이상 n 미만 정수) 함수를 받아서 쓰므로
 * 브라우저에서는 암호학적 난수를, 테스트에서는 고정 난수를 끼울 수 있다.
 *
 * 한 줄(6개)을 뽑는 순서
 *   1) 최근 회차 기준으로 1~45 를 근접 / 처음 / 같은 세 분류로 나눠 둔다 (번호대별로 따져서 합친다).
 *   2) 공 하나마다: 설정한 확률로 분류를 고르고, 그 분류에 남은 번호 중 하나를 고르게 뽑는다.
 *      이것을 여섯 번 되풀이한다. 번호대 구성은 따로 정하지 않고 뽑힌 결과에 맡긴다.
 */

export const NUMBER_MIN = 1;
export const NUMBER_MAX = 45;
export const NUMBERS_PER_GAME = 6;
export const GAMES_PER_RUN = 5;
/** 규칙의 기준이 되는 최근 회차 수 */
export const BASIS_DRAW_COUNT = 6;

/** @typedef {{ id: string, label: string, min: number, max: number }} Band */

/** @type {ReadonlyArray<Readonly<Band>>} */
export const BANDS = Object.freeze(
  [
    { id: "b1", label: "1번대", min: 1, max: 9 },
    { id: "b10", label: "10번대", min: 10, max: 19 },
    { id: "b20", label: "20번대", min: 20, max: 29 },
    { id: "b30", label: "30번대", min: 30, max: 39 },
    { id: "b40", label: "40번대", min: 40, max: 45 },
  ].map(Object.freeze),
);

/**
 * 번호 분류.
 *  - near : 최근 회차에 그 번호대로 나온 번호들 사이의 빈 번호 + 양 끝 바로 옆 번호
 *  - fresh: 최근 회차에 안 나왔고 near 도 아닌 번호
 *  - same : 최근 회차에 그 번호대로 나왔던 번호
 * @typedef {"near" | "fresh" | "same"} Kind
 */

/** @type {ReadonlyArray<Kind>} */
export const KINDS = Object.freeze(["near", "fresh", "same"]);

/** @typedef {{ near: number, fresh: number, same: number }} Weights 분류별 확률(비율) */

/** @type {Readonly<Weights>} */
export const DEFAULT_WEIGHTS = Object.freeze({ near: 34, fresh: 33, same: 33 });

/** @typedef {{ near: number[], fresh: number[], same: number[] }} KindPools 분류별 번호 목록 */
/** @typedef {{ number: number, kind: Kind }} Ball */
/** @typedef {{ balls: Ball[] }} Game */
/** @typedef {(n: number) => number} RandomInt */

/**
 * @param {number} number
 * @returns {number} BANDS 안에서의 위치
 */
export function bandIndexOf(number) {
  const index = BANDS.findIndex((band) => number >= band.min && number <= band.max);
  if (index === -1) throw new RangeError(`로또 번호가 아닙니다: ${number}`);
  return index;
}

/**
 * 설정값을 검사해 쓸 수 있는 확률로 바꾼다.
 * 0~100 사이 정수 3개이고 합이 0보다 커야 한다. 합이 100이 아니면 비율로 쓰인다.
 * @param {unknown} input
 * @returns {Weights | null} 쓸 수 없으면 null
 */
export function sanitizeWeights(input) {
  if (input === null || typeof input !== "object") return null;
  /** @type {Partial<Weights>} */
  const result = {};
  for (const kind of KINDS) {
    const value = /** @type {Record<string, unknown>} */ (input)[kind];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100) return null;
    result[kind] = value;
  }
  const weights = /** @type {Weights} */ (result);
  return weights.near + weights.fresh + weights.same > 0 ? weights : null;
}

/**
 * 한 번호대의 번호들을 근접 / 처음 / 같은 으로 나눈다.
 * @param {Readonly<Band>} band
 * @param {ReadonlySet<number>} appeared 기준 회차에 나온 모든 당첨번호
 * @returns {KindPools}
 */
export function classifyBand(band, appeared) {
  /** @type {KindPools} */
  const pools = { near: [], fresh: [], same: [] };
  let lowest = Infinity;
  let highest = -Infinity;
  for (let n = band.min; n <= band.max; n++) {
    if (!appeared.has(n)) continue;
    lowest = Math.min(lowest, n);
    highest = Math.max(highest, n);
  }
  for (let n = band.min; n <= band.max; n++) {
    if (appeared.has(n)) pools.same.push(n);
    // 나온 번호들의 범위를 양쪽으로 한 칸씩 넓힌 구간 안의 빈 번호 = 사이 번호 + 양 끝 바로 옆
    else if (n >= lowest - 1 && n <= highest + 1) pools.near.push(n);
    else pools.fresh.push(n);
  }
  return pools;
}

/**
 * 기준 회차들로 1~45 전체를 분류한다. 번호대마다 따로 따진 뒤 합친다. 보너스 번호는 쓰지 않는다.
 * @param {ReadonlyArray<{ numbers: ReadonlyArray<number> }>} basisDraws
 * @returns {KindPools} 분류마다 번호 오름차순
 */
export function createKindPools(basisDraws) {
  const appeared = new Set();
  for (const draw of basisDraws) {
    for (const number of draw.numbers) appeared.add(number);
  }
  /** @type {KindPools} */
  const pools = { near: [], fresh: [], same: [] };
  for (const band of BANDS) {
    const part = classifyBand(band, appeared);
    for (const kind of KINDS) pools[kind].push(...part[kind]);
  }
  return pools;
}

/**
 * 번호가 남아 있는 분류 중 하나를 설정한 확률대로 고른다.
 * 번호가 다 떨어진 분류의 몫은 나머지 분류가 비율대로 나눠 갖는다.
 * 남은 분류의 확률이 모두 0이면 남은 번호 전체에서 고르게 뽑히도록 번호 수에 비례해 고른다.
 * @param {KindPools} remaining
 * @param {Weights} weights
 * @param {RandomInt} randomInt
 * @returns {Kind}
 */
function chooseKind(remaining, weights, randomInt) {
  const available = KINDS.filter((kind) => remaining[kind].length > 0);
  if (available.length === 0) throw new Error("뽑을 번호가 남아 있지 않습니다");

  const weightSum = available.reduce((sum, kind) => sum + weights[kind], 0);
  const share = weightSum > 0 ? (/** @type {Kind} */ kind) => weights[kind] : (/** @type {Kind} */ kind) => remaining[kind].length;
  const total = available.reduce((sum, kind) => sum + share(kind), 0);

  let ticket = randomInt(total);
  for (const kind of available) {
    ticket -= share(kind);
    if (ticket < 0) return kind;
  }
  return available[available.length - 1];
}

/**
 * 공을 count 개 차례로 뽑는다. 공 하나마다 설정한 확률로 분류를 고르고 그 분류에서 번호 하나를 뽑는다.
 * @param {KindPools} pools
 * @param {number} count
 * @param {Weights} weights
 * @param {RandomInt} randomInt
 * @returns {Ball[]} 뽑힌 순서
 */
export function pickBalls(pools, count, weights, randomInt) {
  /** @type {KindPools} */
  const remaining = { near: [...pools.near], fresh: [...pools.fresh], same: [...pools.same] };
  /** @type {Ball[]} */
  const picked = [];
  for (let i = 0; i < count; i++) {
    const kind = chooseKind(remaining, weights, randomInt);
    const candidates = remaining[kind];
    const [number] = candidates.splice(randomInt(candidates.length), 1);
    picked.push({ number, kind });
  }
  return picked;
}

/**
 * 한 줄(6개)을 뽑는다.
 * @param {KindPools} pools createKindPools 결과
 * @param {Weights} weights
 * @param {RandomInt} randomInt
 * @returns {Game} balls 는 번호 오름차순
 */
export function pickGame(pools, weights, randomInt) {
  const balls = pickBalls(pools, NUMBERS_PER_GAME, weights, randomInt);
  balls.sort((a, b) => a.number - b.number);
  return { balls };
}

/**
 * 여러 줄을 뽑는다. 같은 줄이 두 번 나오지 않게 한다.
 * @param {KindPools} pools
 * @param {Weights} weights
 * @param {RandomInt} randomInt
 * @param {number} [count]
 * @returns {Game[]}
 */
export function pickGames(pools, weights, randomInt, count = GAMES_PER_RUN) {
  /** @type {Game[]} */
  const games = [];
  const seen = new Set();
  const maxAttempts = count * 50;
  for (let attempt = 0; games.length < count; attempt++) {
    const game = pickGame(pools, weights, randomInt);
    const key = game.balls.map((ball) => ball.number).join(",");
    if (seen.has(key) && attempt < maxAttempts) continue;
    seen.add(key);
    games.push(game);
  }
  return games;
}
