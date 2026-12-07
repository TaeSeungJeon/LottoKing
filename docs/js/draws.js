/**
 * 당첨번호 데이터: 형식 검사, 동행복권 응답 해석, 새 회차 받기.
 * 브라우저와 Node(갱신 스크립트·테스트)가 같이 쓴다.
 *
 * 밖에서 온 값(동행복권 응답, 저장된 값)은 모두 isValidDraw 를 통과해야만 쓴다.
 */

import { BASIS_DRAW_COUNT, NUMBER_MAX, NUMBER_MIN, NUMBERS_PER_GAME } from "./rules.js";

export const API_URL = "https://www.dhlottery.co.kr/lt645/selectPstLt645InfoNew.do";
/** 동행복권이 한 번에 주는 회차 수 */
export const API_PAGE_SIZE = 10;
/** 화면에 보여 주고 저장해 두는 최근 회차 수 (규칙의 기준 회차 수보다 크거나 같아야 한다) */
export const RECENT_DRAW_COUNT = 10;
/** 당첨 등수 수 (1~5등) */
export const PRIZE_RANKS = 5;

const REQUEST_TIMEOUT_MS = 8000;
const MAX_PAGES = 30;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** 1회 추첨 결과가 올라온 시각으로 잡은 기준: 2002-12-07(토) 21:00 KST */
const FIRST_DRAW_UTC_MS = Date.UTC(2002, 11, 7, 12, 0);

/**
 * @typedef {{ round: number, date: string, numbers: number[], bonus: number, prizes?: number[] }} Draw
 *   round: 회차, date: 추첨일(YYYY-MM-DD), numbers: 당첨번호 6개(오름차순), bonus: 보너스 번호,
 *   prizes: 1~5등 한 게임 당첨금(원). 동행복권 응답에 금액이 없으면 빠진다
 * @typedef {{ fetchImpl?: typeof fetch, timeoutMs?: number, maxPages?: number }} RequestOptions
 */

/** @param {unknown} n */
const isLottoNumber = (n) => typeof n === "number" && Number.isInteger(n) && n >= NUMBER_MIN && n <= NUMBER_MAX;

/**
 * @param {unknown} value
 * @returns {value is number[]}
 */
const isPrizeList = (value) =>
  Array.isArray(value) && value.length === PRIZE_RANKS && value.every((won) => Number.isSafeInteger(won) && won >= 0);

/** @param {string} text YYYY-MM-DD */
function isRealDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const time = Date.parse(`${text}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === text;
}

/**
 * @param {unknown} value
 * @returns {value is Draw}
 */
export function isValidDraw(value) {
  if (value === null || typeof value !== "object") return false;
  const { round, date, numbers, bonus, prizes } = /** @type {Record<string, unknown>} */ (value);
  if (typeof round !== "number" || !Number.isInteger(round) || round < 1) return false;
  if (typeof date !== "string" || !isRealDate(date)) return false;
  if (!Array.isArray(numbers) || numbers.length !== NUMBERS_PER_GAME) return false;
  if (!numbers.every(isLottoNumber)) return false;
  if (numbers.some((n, i) => i > 0 && numbers[i - 1] >= n)) return false; // 오름차순 + 중복 없음
  if (prizes !== undefined && !isPrizeList(prizes)) return false;
  return isLottoNumber(bonus) && !numbers.includes(bonus);
}

/**
 * 동행복권 응답의 회차 1건을 Draw 로 바꾼다.
 * @param {unknown} raw
 * @returns {Draw | null} 형식이 다르면 null
 */
export function parseApiDraw(raw) {
  if (raw === null || typeof raw !== "object") return null;
  const item = /** @type {Record<string, unknown>} */ (raw);
  const ymd = String(item.ltRflYmd ?? "");
  if (!/^\d{8}$/.test(ymd)) return null;
  /** @type {Draw} */
  const draw = {
    round: Number(item.ltEpsd),
    date: `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`,
    numbers: [item.tm1WnNo, item.tm2WnNo, item.tm3WnNo, item.tm4WnNo, item.tm5WnNo, item.tm6WnNo]
      .map(Number)
      .sort((a, b) => a - b),
    bonus: Number(item.bnsWnNo),
  };
  // 금액이 없거나 이상하면 금액만 빼고 회차는 쓴다.
  const prizes = [item.rnk1WnAmt, item.rnk2WnAmt, item.rnk3WnAmt, item.rnk4WnAmt, item.rnk5WnAmt].map((won) =>
    won === null || won === undefined || won === "" ? NaN : Number(won),
  );
  if (isPrizeList(prizes)) draw.prizes = prizes;
  return isValidDraw(draw) ? draw : null;
}

/**
 * @param {Draw} draw
 * @param {number[] | undefined} prizes
 * @returns {Draw}
 */
function copyDraw(draw, prizes) {
  /** @type {Draw} */
  const copy = { round: draw.round, date: draw.date, numbers: [...draw.numbers], bonus: draw.bonus };
  if (prizes) copy.prizes = [...prizes];
  return copy;
}

/**
 * @param {Draw} a
 * @param {Draw} b
 */
const sameResult = (a, b) => a.bonus === b.bonus && a.numbers.every((n, i) => n === b.numbers[i]);

/**
 * 여러 목록을 회차 기준으로 합친다. 형식이 틀린 항목은 버리고, 같은 회차는 뒤 목록이 이긴다.
 * 다만 뒤 항목에 금액이 없고 앞 항목과 번호가 같으면 앞 항목의 금액은 남긴다.
 * @param {...unknown} lists
 * @returns {Draw[]} 회차 오름차순
 */
export function mergeDraws(...lists) {
  /** @type {Map<number, Draw>} */
  const byRound = new Map();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!isValidDraw(item)) continue;
      const kept = byRound.get(item.round);
      const prizes = item.prizes ?? (kept && sameResult(kept, item) ? kept.prizes : undefined);
      byRound.set(item.round, copyDraw(item, prizes));
    }
  }
  return [...byRound.values()].sort((a, b) => a.round - b.round);
}

/**
 * 화면에 보여 줄 최근 회차들을 고른다.
 * 가장 최근 회차에서 거슬러 올라가며 회차가 이어지는 데까지만, 최대 count 개.
 * @param {ReadonlyArray<Draw>} draws
 * @param {number} [count]
 * @returns {Draw[]} 회차 오름차순. 없으면 빈 배열
 */
export function recentDraws(draws, count = RECENT_DRAW_COUNT) {
  const sorted = mergeDraws(draws);
  if (sorted.length === 0) return [];
  let start = sorted.length - 1;
  while (start > 0 && sorted.length - start < count && sorted[start - 1].round === sorted[start].round - 1) start--;
  return sorted.slice(start);
}

/**
 * 규칙의 기준이 되는 가장 최근 회차들을 고른다.
 * @param {ReadonlyArray<Draw>} draws
 * @param {number} [count]
 * @returns {Draw[] | null} 연속된 최근 count 회차. 모자라거나 중간이 비면 null
 */
export function latestBasis(draws, count = BASIS_DRAW_COUNT) {
  const tail = mergeDraws(draws).slice(-count);
  if (tail.length < count) return null;
  const isContiguous = tail.every((draw, i) => draw.round === tail[0].round + i);
  return isContiguous ? tail : null;
}

/**
 * 오늘 기준으로 결과가 나와 있을 가장 최근 회차를 날짜로 어림한다 (매주 토요일 추첨).
 * 저장된 회차가 하나도 없을 때 시작점을 잡는 용도로만 쓴다.
 * @param {Date} [now]
 */
export function estimateLatestRound(now = new Date()) {
  return Math.max(1, Math.floor((now.getTime() - FIRST_DRAW_UTC_MS) / WEEK_MS) + 1);
}

/**
 * round 회 추첨일 (1회 2002-12-07부터 매주 토요일).
 * @param {number} round
 * @returns {string} YYYY-MM-DD
 */
export function drawDateOf(round) {
  return new Date(Date.UTC(2002, 11, 7) + (round - 1) * WEEK_MS).toISOString().slice(0, 10);
}

/**
 * @param {Record<string, string>} params
 * @param {RequestOptions} options
 * @returns {Promise<Draw[]>} 회차 오름차순
 */
async function requestDraws(params, { fetchImpl = globalThis.fetch, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${API_URL}?${new URLSearchParams(params)}`, {
      signal: controller.signal,
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) throw new Error(`동행복권 응답 오류 (HTTP ${response.status})`);
    const list = (await response.json())?.data?.list;
    if (!Array.isArray(list)) throw new Error("동행복권 응답 형식이 달라졌습니다");
    const draws = list.map(parseApiDraw);
    if (draws.some((draw) => draw === null)) throw new Error("동행복권 응답에 형식이 다른 회차가 있습니다");
    return /** @type {Draw[]} */ (draws).sort((a, b) => a.round - b.round);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * afterRound 다음 회차부터 최신 회차까지 받는다.
 * @param {number} afterRound 이미 갖고 있는 마지막 회차
 * @param {RequestOptions} [options]
 * @returns {Promise<Draw[]>} 회차 오름차순. 새 회차가 없으면 빈 배열
 */
export async function fetchNewerDraws(afterRound, options = {}) {
  if (!Number.isInteger(afterRound) || afterRound < 1) {
    throw new RangeError(`기준 회차가 잘못됐습니다: ${afterRound}`);
  }
  const maxPages = options.maxPages ?? MAX_PAGES;
  /** @type {Draw[]} */
  const collected = [];
  let cursor = afterRound;

  for (let page = 0; page < maxPages; page++) {
    const pageDraws = await requestDraws({ srchDir: "latest", srchCursorLtEpsd: String(cursor) }, options);
    const fresh = pageDraws.filter((draw) => draw.round > cursor);
    if (fresh.length === 0) break;
    if (fresh.some((draw, i) => draw.round !== cursor + 1 + i)) {
      throw new Error("동행복권 응답에서 회차가 건너뛰었습니다");
    }
    collected.push(...fresh);
    cursor = fresh[fresh.length - 1].round;
    if (pageDraws.length < API_PAGE_SIZE) break; // 마지막 쪽
  }
  return collected;
}

/**
 * round 회 앞뒤 회차를 받는다 (동행복권 기준 round-5 ~ round+4, 최대 10회차).
 * @param {number} round
 * @param {RequestOptions} [options]
 * @returns {Promise<Draw[]>} 회차 오름차순. 아직 추첨 전인 회차면 빈 배열
 */
export async function fetchDrawsAround(round, options = {}) {
  if (!Number.isInteger(round) || round < 1) throw new RangeError(`회차가 잘못됐습니다: ${round}`);
  return requestDraws({ srchDir: "center", srchLtEpsd: String(round) }, options);
}

/**
 * 저장된 회차가 하나도 없을 때 최신 회차들을 처음부터 받는다.
 * 날짜로 어림한 회차 근처를 받은 뒤, 그 뒤 회차가 더 있으면 이어서 받는다.
 * @param {RequestOptions & { now?: Date }} [options]
 * @returns {Promise<Draw[]>} 회차 오름차순. 못 찾으면 빈 배열
 */
export async function fetchLatestDraws(options = {}) {
  const estimate = estimateLatestRound(options.now);
  // 토요일 밤 추첨 직후에는 어림한 회차가 아직 안 올라왔을 수 있어 앞 회차도 시도한다.
  for (const round of [estimate, estimate - 1, estimate - 2]) {
    if (round < 1) break;
    const around = await fetchDrawsAround(round, options);
    if (around.length === 0) continue;
    const newer = await fetchNewerDraws(around[around.length - 1].round, options);
    return mergeDraws(around, newer);
  }
  return [];
}

/**
 * 사이트와 함께 올려 둔 회차 파일을 읽는다.
 * @param {string} [url]
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<Draw[]>}
 */
export async function loadBundledDraws(url = "./data/draws.json", fetchImpl = globalThis.fetch) {
  const response = await fetchImpl(url, { cache: "no-cache" });
  if (!response.ok) throw new Error(`회차 파일을 읽지 못했습니다 (HTTP ${response.status})`);
  return mergeDraws(await response.json());
}
