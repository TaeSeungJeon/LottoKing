/**
 * 테스트용 고정 난수 (mulberry32). 같은 seed 면 항상 같은 순서가 나온다.
 * @param {number} seed
 * @returns {(n: number) => number}
 */
export function seededRandomInt(seed) {
  let state = seed >>> 0;
  return function randomInt(n) {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}

/** 테스트에 쓰는 최근 6회차 */
export const SAMPLE_DRAWS = [
  { round: 1247, date: "2026-10-24", numbers: [8, 14, 21, 22, 42, 45], bonus: 24 },
  { round: 1248, date: "2026-10-31", numbers: [16, 18, 27, 36, 38, 42], bonus: 22 },
  { round: 1249, date: "2026-11-07", numbers: [2, 11, 16, 25, 34, 35], bonus: 14 },
  { round: 1250, date: "2026-11-14", numbers: [1, 5, 18, 23, 27, 28], bonus: 8 },
  { round: 1251, date: "2026-11-21", numbers: [14, 18, 19, 29, 40, 45], bonus: 1 },
  { round: 1252, date: "2026-11-28", numbers: [9, 19, 23, 28, 33, 44], bonus: 43 },
];

/**
 * 동행복권 응답 1건 모양을 만든다.
 * @param {number} round
 */
export function apiItem(round) {
  const base = ((round * 7) % 30) + 1;
  const date = new Date(Date.UTC(2002, 11, 7) + (round - 1) * 7 * 86400000);
  return {
    ltEpsd: round,
    ltRflYmd: date.toISOString().slice(0, 10).replaceAll("-", ""),
    tm1WnNo: base,
    tm2WnNo: base + 2,
    tm3WnNo: base + 4,
    tm4WnNo: base + 7,
    tm5WnNo: base + 10,
    tm6WnNo: base + 13,
    bnsWnNo: base + 1,
    rnk1WnAmt: 2000000000 + round,
    rnk2WnAmt: 50000000 + round,
    rnk3WnAmt: 1500000 + round,
    rnk4WnAmt: 50000,
    rnk5WnAmt: 5000,
  };
}

/**
 * latestRound 회까지 있는 동행복권을 흉내 내는 fetch.
 * @param {number} latestRound
 * @returns {{ fetchImpl: typeof fetch, calls: string[] }}
 */
export function fakeLotteryFetch(latestRound) {
  /** @type {string[]} */
  const calls = [];
  const fetchImpl = /** @type {typeof fetch} */ (
    async (input) => {
      const url = new URL(String(input));
      calls.push(url.search);
      const direction = url.searchParams.get("srchDir");
      /** @type {number[]} */
      let rounds = [];
      if (direction === "latest") {
        const cursor = Number(url.searchParams.get("srchCursorLtEpsd"));
        if (cursor >= 1 && cursor <= latestRound) {
          for (let r = cursor + 1; r <= Math.min(cursor + 10, latestRound); r++) rounds.push(r);
        }
      } else if (direction === "center") {
        const center = Number(url.searchParams.get("srchLtEpsd"));
        if (center >= 1 && center <= latestRound) {
          for (let r = center - 5; r <= center + 4; r++) if (r >= 1 && r <= latestRound) rounds.push(r);
          if (center + 4 > latestRound) rounds = rounds.slice(-10);
        }
      }
      // 실제 응답처럼 최신 회차가 앞에 온다.
      const list = rounds.reverse().map(apiItem);
      return new Response(JSON.stringify({ resultCode: null, resultMessage: null, data: { list } }), { status: 200 });
    }
  );
  return { fetchImpl, calls };
}
