import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  drawDateOf,
  estimateLatestRound,
  fetchDrawsAround,
  fetchLatestDraws,
  fetchNewerDraws,
  isValidDraw,
  latestBasis,
  loadBundledDraws,
  mergeDraws,
  parseApiDraw,
  recentDraws,
} from "../docs/js/draws.js";
import { SAMPLE_DRAWS, apiItem, fakeLotteryFetch } from "./helpers.mjs";

/** @param {unknown} body */
const jsonFetch = (body, status = 200) => /** @type {typeof fetch} */ (async () => new Response(JSON.stringify(body), { status }));

describe("회차 형식 검사", () => {
  const good = SAMPLE_DRAWS[5];

  it("올바른 회차를 통과시킨다", () => {
    assert.ok(isValidDraw(good));
  });

  it("잘못된 회차를 거른다", () => {
    const cases = {
      "객체가 아님": null,
      "회차가 0": { ...good, round: 0 },
      "회차가 문자열": { ...good, round: "1252" },
      "없는 날짜": { ...good, date: "2026-02-30" },
      "날짜 형식 다름": { ...good, date: "20261128" },
      "번호 5개": { ...good, numbers: [9, 19, 23, 28, 33] },
      "번호 중복": { ...good, numbers: [9, 19, 23, 23, 33, 44] },
      "오름차순 아님": { ...good, numbers: [19, 9, 23, 28, 33, 44] },
      "범위 밖 번호": { ...good, numbers: [9, 19, 23, 28, 33, 46] },
      "소수 번호": { ...good, numbers: [9.5, 19, 23, 28, 33, 44] },
      "보너스가 당첨번호와 겹침": { ...good, bonus: 44 },
      "보너스 범위 밖": { ...good, bonus: 0 },
      "당첨금 4개": { ...good, prizes: [1, 2, 3, 4] },
      "당첨금 음수": { ...good, prizes: [1, 2, 3, 4, -5] },
      "당첨금 소수": { ...good, prizes: [1, 2, 3, 4, 5.5] },
      "당첨금 문자열": { ...good, prizes: [1, 2, 3, 4, "5000"] },
      "당첨금이 목록 아님": { ...good, prizes: null },
    };
    for (const [name, value] of Object.entries(cases)) assert.equal(isValidDraw(value), false, name);
  });

  it("당첨금은 없어도 되고, 있으면 1~5등 5개다", () => {
    assert.ok(isValidDraw({ ...good, prizes: [1759099758, 55844437, 1266451, 50000, 5000] }));
    assert.ok(isValidDraw({ ...good, prizes: [0, 0, 0, 0, 0] })); // 1등이 없던 회차
  });
});

describe("동행복권 응답 해석", () => {
  it("응답 1건을 회차로 바꾸고 번호를 오름차순으로 정리한다", () => {
    const raw = { ltEpsd: 1252, ltRflYmd: "20261128", tm1WnNo: 44, tm2WnNo: 9, tm3WnNo: 23, tm4WnNo: 19, tm5WnNo: 33, tm6WnNo: 28, bnsWnNo: 43, rnk1WnNope: 12 };
    assert.deepEqual(parseApiDraw(raw), SAMPLE_DRAWS[5]);
  });

  it("문자열 숫자도 받는다", () => {
    const raw = { ltEpsd: "1252", ltRflYmd: 20261128, tm1WnNo: "9", tm2WnNo: "19", tm3WnNo: "23", tm4WnNo: "28", tm5WnNo: "33", tm6WnNo: "44", bnsWnNo: "43" };
    assert.deepEqual(parseApiDraw(raw), SAMPLE_DRAWS[5]);
  });

  it("1~5등 한 게임 당첨금을 함께 읽는다", () => {
    const raw = {
      ltEpsd: "1252",
      ltRflYmd: "20261128",
      tm1WnNo: 9,
      tm2WnNo: 19,
      tm3WnNo: 23,
      tm4WnNo: 28,
      tm5WnNo: 33,
      tm6WnNo: 44,
      bnsWnNo: 43,
      rnk1WnAmt: 1759099758,
      rnk2WnAmt: "55844437",
      rnk3WnAmt: 1266451,
      rnk4WnAmt: 50000,
      rnk5WnAmt: 5000,
      rnk1SumWnAmt: 28145596128,
    };
    assert.deepEqual(parseApiDraw(raw), { ...SAMPLE_DRAWS[5], prizes: [1759099758, 55844437, 1266451, 50000, 5000] });
  });

  it("당첨금이 빠지거나 이상하면 금액만 빼고 회차는 쓴다", () => {
    const raw = apiItem(1252);
    for (const broken of [{ rnk3WnAmt: undefined }, { rnk3WnAmt: null }, { rnk3WnAmt: "" }, { rnk3WnAmt: "<b>" }, { rnk3WnAmt: -1 }, { rnk3WnAmt: 1.5 }]) {
      const draw = parseApiDraw({ ...raw, ...broken });
      assert.ok(draw, JSON.stringify(broken));
      assert.equal("prizes" in draw, false, JSON.stringify(broken));
    }
  });

  it("빠지거나 이상한 값이 있으면 null 이다", () => {
    const raw = apiItem(100);
    assert.equal(parseApiDraw(null), null);
    assert.equal(parseApiDraw("x"), null);
    assert.equal(parseApiDraw({ ...raw, tm6WnNo: undefined }), null);
    assert.equal(parseApiDraw({ ...raw, tm6WnNo: raw.tm5WnNo }), null);
    assert.equal(parseApiDraw({ ...raw, ltRflYmd: "2026-11-28" }), null);
    assert.equal(parseApiDraw({ ...raw, bnsWnNo: "<script>" }), null);
  });
});

describe("회차 합치기와 기준 회차 고르기", () => {
  it("회차순으로 정렬하고 중복·잘못된 항목을 정리한다", () => {
    const merged = mergeDraws([SAMPLE_DRAWS[2], SAMPLE_DRAWS[0], { round: "bad" }], "not a list", [SAMPLE_DRAWS[0], SAMPLE_DRAWS[1]]);
    assert.deepEqual(merged.map((draw) => draw.round), [1247, 1248, 1249]);
  });

  it("합친 결과는 원본과 따로 논다", () => {
    const withPrizes = { ...SAMPLE_DRAWS[0], prizes: [1, 2, 3, 4, 5] };
    const merged = mergeDraws([withPrizes]);
    merged[0].numbers.push(99);
    merged[0].prizes?.push(6);
    assert.equal(SAMPLE_DRAWS[0].numbers.length, 6);
    assert.equal(withPrizes.prizes.length, 5);
  });

  it("금액 없는 같은 회차가 뒤에 와도 앞의 당첨금은 남긴다", () => {
    const priced = { ...SAMPLE_DRAWS[5], prizes: [1, 2, 3, 4, 5] };
    assert.deepEqual(mergeDraws([priced], [SAMPLE_DRAWS[5]])[0].prizes, [1, 2, 3, 4, 5]);
    // 뒤 항목에 금액이 있으면 뒤 금액이 이긴다.
    assert.deepEqual(mergeDraws([priced], [{ ...SAMPLE_DRAWS[5], prizes: [9, 9, 9, 9, 9] }])[0].prizes, [9, 9, 9, 9, 9]);
    // 번호가 달라졌으면 옛 금액은 버린다.
    const changed = { ...SAMPLE_DRAWS[5], bonus: 1 };
    assert.equal("prizes" in mergeDraws([priced], [changed])[0], false);
  });

  it("가장 최근의 연속된 6회차를 고른다", () => {
    const older = { round: 1246, date: "2026-10-17", numbers: [1, 2, 3, 4, 5, 6], bonus: 7 };
    assert.deepEqual(latestBasis([...SAMPLE_DRAWS, older])?.map((draw) => draw.round), [1247, 1248, 1249, 1250, 1251, 1252]);
  });

  it("보여 줄 회차는 최근 것부터 이어지는 데까지, 최대 10회차다", () => {
    const many = Array.from({ length: 14 }, (_, i) => /** @type {import("../docs/js/draws.js").Draw} */ (parseApiDraw(apiItem(1240 + i))));
    assert.deepEqual(recentDraws(many).map((draw) => draw.round), [1244, 1245, 1246, 1247, 1248, 1249, 1250, 1251, 1252, 1253]);
    assert.deepEqual(recentDraws(many, 3).map((draw) => draw.round), [1251, 1252, 1253]);
    assert.deepEqual(recentDraws(SAMPLE_DRAWS).map((draw) => draw.round), [1247, 1248, 1249, 1250, 1251, 1252]);
    // 중간이 비면 빈 곳 뒤쪽만 쓴다.
    const gapped = many.filter((draw) => draw.round !== 1249);
    assert.deepEqual(recentDraws(gapped).map((draw) => draw.round), [1250, 1251, 1252, 1253]);
    assert.deepEqual(recentDraws([]), []);
    assert.deepEqual(recentDraws(/** @type {any} */ ([{ round: "bad" }])), []);
  });

  it("6회차가 안 되거나 중간이 비면 null 이다", () => {
    assert.equal(latestBasis(SAMPLE_DRAWS.slice(1)), null);
    assert.equal(latestBasis([...SAMPLE_DRAWS.slice(0, 3), ...SAMPLE_DRAWS.slice(4), { ...SAMPLE_DRAWS[5], round: 1253, date: "2026-12-05" }]), null);
    assert.equal(latestBasis([]), null);
  });
});

describe("새 회차 받기", () => {
  it("새 회차가 없으면 한 번만 묻고 끝난다", async () => {
    const { fetchImpl, calls } = fakeLotteryFetch(1252);
    assert.deepEqual(await fetchNewerDraws(1252, { fetchImpl }), []);
    assert.deepEqual(calls, ["?srchDir=latest&srchCursorLtEpsd=1252"]);
  });

  it("새 회차가 몇 개뿐이면 한 번에 받는다", async () => {
    const { fetchImpl, calls } = fakeLotteryFetch(1255);
    const draws = await fetchNewerDraws(1252, { fetchImpl });
    assert.deepEqual(draws.map((draw) => draw.round), [1253, 1254, 1255]);
    assert.equal(calls.length, 1);
  });

  it("오래 안 열었으면 10회차씩 이어서 끝까지 받는다", async () => {
    const { fetchImpl, calls } = fakeLotteryFetch(1280);
    const draws = await fetchNewerDraws(1252, { fetchImpl });
    assert.deepEqual(draws.map((draw) => draw.round), Array.from({ length: 28 }, (_, i) => 1253 + i));
    assert.deepEqual(calls.map((query) => new URLSearchParams(query).get("srchCursorLtEpsd")), ["1252", "1262", "1272"]);
  });

  it("최대 쪽수를 넘기지 않는다", async () => {
    const { fetchImpl, calls } = fakeLotteryFetch(2000);
    const draws = await fetchNewerDraws(1252, { fetchImpl, maxPages: 2 });
    assert.equal(draws.length, 20);
    assert.equal(calls.length, 2);
  });

  it("쿠키 없이, 캐시 없이 요청한다", async () => {
    /** @type {RequestInit | undefined} */
    let seen;
    const fetchImpl = /** @type {typeof fetch} */ (
      async (_url, init) => {
        seen = init;
        return new Response(JSON.stringify({ data: { list: [] } }));
      }
    );
    await fetchNewerDraws(1252, { fetchImpl });
    assert.equal(seen?.credentials, "omit");
    assert.equal(seen?.cache, "no-store");
    assert.ok(seen?.signal instanceof AbortSignal);
  });

  it("응답이 이상하면 조용히 넘어가지 않고 오류를 낸다", async () => {
    await assert.rejects(fetchNewerDraws(1252, { fetchImpl: jsonFetch({}, 500) }), /HTTP 500/);
    await assert.rejects(fetchNewerDraws(1252, { fetchImpl: jsonFetch({ data: {} }) }), /형식이 달라졌습니다/);
    await assert.rejects(fetchNewerDraws(1252, { fetchImpl: jsonFetch({ data: { list: [{ ltEpsd: 1253 }] } }) }), /형식이 다른 회차/);
    await assert.rejects(fetchNewerDraws(1252, { fetchImpl: jsonFetch({ data: { list: [apiItem(1255)] } }) }), /건너뛰었습니다/);
    await assert.rejects(fetchNewerDraws(1252, { fetchImpl: /** @type {typeof fetch} */ (async () => new Response("<html>")) }));
    await assert.rejects(fetchNewerDraws(0, { fetchImpl: jsonFetch({ data: { list: [] } }) }), RangeError);
  });

  it("응답이 너무 늦으면 끊는다", async () => {
    const fetchImpl = /** @type {typeof fetch} */ (
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        })
    );
    await assert.rejects(fetchNewerDraws(1252, { fetchImpl, timeoutMs: 20 }), /aborted/);
  });
});

describe("지난 회차 받기 (저장한 번호 결과 확인용)", () => {
  it("그 회차 앞뒤를 당첨금과 함께 받는다", async () => {
    const { fetchImpl, calls } = fakeLotteryFetch(1253);
    const draws = await fetchDrawsAround(1200, { fetchImpl });
    assert.deepEqual(draws.map((draw) => draw.round), [1195, 1196, 1197, 1198, 1199, 1200, 1201, 1202, 1203, 1204]);
    assert.deepEqual(draws.find((draw) => draw.round === 1200)?.prizes, [2000001200, 50001200, 1501200, 50000, 5000]);
    assert.deepEqual(calls, ["?srchDir=center&srchLtEpsd=1200"]);
  });

  it("아직 추첨 전인 회차면 빈 목록이다", async () => {
    const { fetchImpl } = fakeLotteryFetch(1253);
    assert.deepEqual(await fetchDrawsAround(1254, { fetchImpl }), []);
  });

  it("회차가 잘못되면 묻지 않고 오류를 낸다", async () => {
    const { fetchImpl, calls } = fakeLotteryFetch(1253);
    await assert.rejects(fetchDrawsAround(0, { fetchImpl }), RangeError);
    await assert.rejects(fetchDrawsAround(1.5, { fetchImpl }), RangeError);
    assert.equal(calls.length, 0);
  });

  it("회차 번호로 추첨일(토요일)을 안다", () => {
    assert.equal(drawDateOf(1), "2002-12-07");
    assert.equal(drawDateOf(1252), "2026-11-28");
    assert.equal(drawDateOf(1254), "2026-12-12");
    for (const draw of SAMPLE_DRAWS) assert.equal(drawDateOf(draw.round), draw.date);
  });
});

describe("저장된 회차가 없을 때 처음부터 받기", () => {
  it("날짜로 최신 회차를 어림한다", () => {
    assert.equal(estimateLatestRound(new Date("2002-12-07T12:00:00Z")), 1);
    assert.equal(estimateLatestRound(new Date("2026-11-28T11:59:00Z")), 1251); // 추첨 당일 21시 전
    assert.equal(estimateLatestRound(new Date("2026-11-28T12:00:00Z")), 1252);
    assert.equal(estimateLatestRound(new Date("2026-11-30T02:00:00Z")), 1252);
    assert.equal(estimateLatestRound(new Date("1999-01-01T00:00:00Z")), 1);
  });

  it("어림한 회차가 맞으면 한 번에 최근 회차를 받는다", async () => {
    const { fetchImpl } = fakeLotteryFetch(1252);
    const draws = await fetchLatestDraws({ fetchImpl, now: new Date("2026-11-30T02:00:00Z") });
    assert.deepEqual(latestBasis(draws)?.map((draw) => draw.round), [1247, 1248, 1249, 1250, 1251, 1252]);
  });

  it("어림한 회차가 아직 안 올라왔으면 앞 회차로 다시 시도한다", async () => {
    const { fetchImpl, calls } = fakeLotteryFetch(1251);
    const draws = await fetchLatestDraws({ fetchImpl, now: new Date("2026-11-28T12:30:00Z") });
    assert.equal(draws[draws.length - 1].round, 1251);
    assert.equal(new URLSearchParams(calls[0]).get("srchLtEpsd"), "1252");
    assert.equal(new URLSearchParams(calls[1]).get("srchLtEpsd"), "1251");
  });

  it("끝내 못 찾으면 빈 목록이다", async () => {
    const { fetchImpl } = fakeLotteryFetch(100);
    assert.deepEqual(await fetchLatestDraws({ fetchImpl, now: new Date("2026-11-30T02:00:00Z") }), []);
  });
});

describe("함께 올린 회차 파일 읽기", () => {
  it("올바른 회차만 읽는다", async () => {
    const draws = await loadBundledDraws("./data/draws.json", jsonFetch([...SAMPLE_DRAWS, { round: -1 }]));
    assert.equal(draws.length, 6);
  });

  it("파일이 없으면 오류를 낸다", async () => {
    await assert.rejects(loadBundledDraws("./data/draws.json", jsonFetch({}, 404)), /HTTP 404/);
  });
});
