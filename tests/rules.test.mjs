import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  BANDS,
  DEFAULT_WEIGHTS,
  GAMES_PER_RUN,
  KINDS,
  NUMBERS_PER_GAME,
  bandIndexOf,
  classifyBand,
  createKindPools,
  pickBalls,
  pickGame,
  pickGames,
  sanitizeWeights,
} from "../docs/js/rules.js";
import { SAMPLE_DRAWS, seededRandomInt } from "./helpers.mjs";

const [BAND_1, BAND_10, , , BAND_40] = BANDS;

/** 화면의 확률 설정에서 바꿔 넣은 값을 흉내 낸다 */
const TUNED = { near: 50, fresh: 30, same: 20 };

/** 분류마다 번호가 넉넉해서 여섯 개를 뽑는 동안 어느 분류도 바닥나지 않는 후보 */
const ROOMY_POOLS = {
  near: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  fresh: [16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
  same: [31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45],
};

describe("번호대", () => {
  it("1~45 를 빠짐없이 한 번씩만 덮는다", () => {
    const covered = BANDS.flatMap((band) => Array.from({ length: band.max - band.min + 1 }, (_, i) => band.min + i));
    assert.deepEqual(covered, Array.from({ length: 45 }, (_, i) => i + 1));
  });

  it("번호가 속한 번호대를 찾는다", () => {
    assert.equal(bandIndexOf(1), 0);
    assert.equal(bandIndexOf(9), 0);
    assert.equal(bandIndexOf(10), 1);
    assert.equal(bandIndexOf(39), 3);
    assert.equal(bandIndexOf(45), 4);
    assert.throws(() => bandIndexOf(0), RangeError);
    assert.throws(() => bandIndexOf(46), RangeError);
  });
});

describe("번호 분류 (근접 / 처음 / 같은)", () => {
  it("나온 번호 사이의 빈 번호와 양 끝 바로 옆 번호가 근접이다", () => {
    // 예시: 1번대에서 7, 5, 8, 7, 3 이 나왔다.
    assert.deepEqual(classifyBand(BAND_1, new Set([7, 5, 8, 3])), {
      near: [2, 4, 6, 9],
      fresh: [1],
      same: [3, 5, 7, 8],
    });
    assert.deepEqual(classifyBand(BAND_10, new Set([12, 13, 15, 17, 18])), {
      near: [11, 14, 16, 19],
      fresh: [10],
      same: [12, 13, 15, 17, 18],
    });
  });

  it("근접 번호는 번호대를 넘어가지 않는다", () => {
    // 19 옆의 20 은 20번대라서 10번대의 근접이 아니다. 다른 번호대의 번호도 영향을 주지 않는다.
    assert.deepEqual(classifyBand(BAND_10, new Set([19, 20, 9])), {
      near: [18],
      fresh: [10, 11, 12, 13, 14, 15, 16, 17],
      same: [19],
    });
    assert.deepEqual(classifyBand(BAND_40, new Set([40, 45])), { near: [41, 42, 43, 44], fresh: [], same: [40, 45] });
  });

  it("그 번호대가 한 번도 안 나왔으면 전부 처음 나오는 번호다", () => {
    assert.deepEqual(classifyBand(BAND_40, new Set([1, 2, 39])), {
      near: [],
      fresh: [40, 41, 42, 43, 44, 45],
      same: [],
    });
  });

  it("기준 회차 전체로 1~45 를 분류하고 보너스 번호는 쓰지 않는다", () => {
    const pools = createKindPools(SAMPLE_DRAWS);
    assert.deepEqual(pools.near, [3, 4, 6, 7, 10, 12, 13, 15, 17, 20, 24, 26, 32, 37, 39, 41, 43]);
    assert.deepEqual(pools.fresh, [30, 31]);
    // 보너스로만 나온 43 은 '같은'이 아니라 40번대의 사이 번호(근접)다.
    assert.ok(!pools.same.includes(43));
    const all = [...pools.near, ...pools.fresh, ...pools.same].sort((a, b) => a - b);
    assert.deepEqual(all, Array.from({ length: 45 }, (_, i) => i + 1));
  });
});

describe("확률 설정 검사", () => {
  it("0~100 정수 3개이고 합이 0보다 크면 통과한다", () => {
    assert.deepEqual(sanitizeWeights({ near: 50, fresh: 30, same: 20 }), { near: 50, fresh: 30, same: 20 });
    assert.deepEqual(sanitizeWeights({ near: 0, fresh: 0, same: 1, extra: 9 }), { near: 0, fresh: 0, same: 1 });
  });

  it("잘못된 값은 거른다", () => {
    for (const bad of [
      null,
      "50/30/20",
      {},
      { near: 50, fresh: 30 },
      { near: 0, fresh: 0, same: 0 },
      { near: -1, fresh: 30, same: 20 },
      { near: 101, fresh: 30, same: 20 },
      { near: 5.5, fresh: 30, same: 20 },
      { near: "50", fresh: 30, same: 20 },
      { near: NaN, fresh: 30, same: 20 },
    ]) {
      assert.equal(sanitizeWeights(bad), null, JSON.stringify(bad));
    }
  });
});

describe("공 하나마다 설정한 확률이 적용된다", () => {
  /**
   * 공을 count 개씩 뽑기를 되풀이해 몇 번째 공이 어느 분류였는지 비율을 잰다.
   * @param {import("../docs/js/rules.js").KindPools} pools
   * @param {import("../docs/js/rules.js").Weights} weights
   * @param {number} count
   * @returns {Record<string, number>[]} 공 순서별 분류 비율
   */
  function measure(pools, weights, count, runs = 60000) {
    const randomInt = seededRandomInt(3);
    const tallies = Array.from({ length: count }, () => ({ near: 0, fresh: 0, same: 0 }));
    for (let i = 0; i < runs; i++) {
      pickBalls(pools, count, weights, randomInt).forEach((ball, position) => (tallies[position][ball.kind] += 1));
    }
    return tallies.map((tally) => ({ near: tally.near / runs, fresh: tally.fresh / runs, same: tally.same / runs }));
  }

  /**
   * @param {Record<string, number>} rate
   * @param {Record<string, number>} expected
   * @param {string} label
   */
  function assertRate(rate, expected, label) {
    for (const kind of KINDS) {
      assert.ok(Math.abs(rate[kind] - expected[kind]) < 0.01, `${label} ${kind}: ${rate[kind]} vs ${expected[kind]}`);
    }
  }

  it("기본 확률은 34 / 33 / 33 이고 그대로 적용된다", () => {
    assert.deepEqual({ ...DEFAULT_WEIGHTS }, { near: 34, fresh: 33, same: 33 });
    assertRate(measure(ROOMY_POOLS, DEFAULT_WEIGHTS, 1)[0], { near: 0.34, fresh: 0.33, same: 0.33 }, "첫 공");
  });

  it("설정에서 바꾼 확률이 여섯 공 모두에 똑같이 적용된다", () => {
    measure(ROOMY_POOLS, TUNED, NUMBERS_PER_GAME).forEach((rate, position) => {
      assertRate(rate, { near: 0.5, fresh: 0.3, same: 0.2 }, `${position + 1}번째 공`);
    });
  });

  it("분류의 번호 수가 달라도 확률은 설정값을 따른다", () => {
    // 근접이 2개뿐이고 같은이 20개여도 첫 공이 근접일 확률은 설정값 그대로다.
    const lopsided = { near: [1, 2], fresh: [3, 4, 5], same: Array.from({ length: 20 }, (_, i) => 10 + i) };
    assertRate(measure(lopsided, TUNED, 1)[0], { near: 0.5, fresh: 0.3, same: 0.2 }, "첫 공");
  });

  it("합이 100이 아니면 비율로 적용된다", () => {
    assertRate(measure(ROOMY_POOLS, { near: 2, fresh: 1, same: 1 }, 1)[0], { near: 0.5, fresh: 0.25, same: 0.25 }, "첫 공");
  });

  it("번호가 다 떨어진 분류의 몫은 나머지가 비율대로 나눠 갖는다", () => {
    const rate = measure({ ...ROOMY_POOLS, fresh: [] }, TUNED, 1)[0];
    assert.equal(rate.fresh, 0);
    assertRate(rate, { near: 50 / 70, fresh: 0, same: 20 / 70 }, "첫 공");
  });

  it("남은 분류의 확률이 모두 0이면 남은 번호에서 고르게 뽑는다", () => {
    const rate = measure({ near: [], fresh: [10], same: [12, 13, 15] }, { near: 100, fresh: 0, same: 0 }, 1)[0];
    assertRate(rate, { near: 0, fresh: 0.25, same: 0.75 }, "첫 공");
  });

  it("분류 안에서는 번호가 고르게 나온다", () => {
    const randomInt = seededRandomInt(4);
    const counts = new Map();
    const runs = 60000;
    for (let i = 0; i < runs; i++) {
      const { number, kind } = pickBalls(ROOMY_POOLS, 1, { near: 100, fresh: 0, same: 0 }, randomInt)[0];
      assert.equal(kind, "near");
      counts.set(number, (counts.get(number) ?? 0) + 1);
    }
    assert.deepEqual([...counts.keys()].sort((a, b) => a - b), ROOMY_POOLS.near);
    for (const count of counts.values()) assert.ok(Math.abs(count / runs - 1 / 15) < 0.006);
  });

  it("같은 번호를 두 번 뽑지 않고, 원래 후보 목록을 바꾸지 않는다", () => {
    const randomInt = seededRandomInt(5);
    const before = structuredClone(ROOMY_POOLS);
    for (let i = 0; i < 500; i++) {
      const picked = pickBalls(ROOMY_POOLS, 12, TUNED, randomInt);
      assert.equal(new Set(picked.map((ball) => ball.number)).size, 12);
      for (const ball of picked) assert.ok(ROOMY_POOLS[ball.kind].includes(ball.number));
    }
    assert.deepEqual(ROOMY_POOLS, before);
  });

  it("번호를 전부 뽑을 수 있고, 그보다 많이 뽑으려 하면 오류가 난다", () => {
    const all = pickBalls(ROOMY_POOLS, 45, TUNED, seededRandomInt(6));
    assert.deepEqual(all.map((ball) => ball.number).sort((a, b) => a - b), Array.from({ length: 45 }, (_, i) => i + 1));
    assert.throws(() => pickBalls(ROOMY_POOLS, 46, TUNED, seededRandomInt(6)));
  });
});

describe("한 줄 / 다섯 줄 뽑기", () => {
  const pools = createKindPools(SAMPLE_DRAWS);

  it("한 줄은 서로 다른 번호 6개이고 오름차순이며 분류가 맞다", () => {
    const randomInt = seededRandomInt(7);
    for (let i = 0; i < 3000; i++) {
      const { balls } = pickGame(pools, TUNED, randomInt);
      const numbers = balls.map((ball) => ball.number);
      assert.equal(numbers.length, NUMBERS_PER_GAME);
      assert.equal(new Set(numbers).size, NUMBERS_PER_GAME);
      assert.deepEqual(numbers, [...numbers].sort((a, b) => a - b));
      for (const ball of balls) assert.ok(pools[ball.kind].includes(ball.number), `${ball.number} 은 ${ball.kind} 가 아니다`);
    }
  });

  it("번호대 구성이 매번 달라진다", () => {
    const randomInt = seededRandomInt(8);
    const seen = new Set();
    for (let i = 0; i < 300; i++) {
      const counts = BANDS.map(() => 0);
      for (const ball of pickGame(pools, TUNED, randomInt).balls) counts[bandIndexOf(ball.number)] += 1;
      seen.add(counts.join("-"));
    }
    assert.ok(seen.size > 30, `구성 종류 ${seen.size}`);
  });

  it("한 번에 서로 다른 5줄을 뽑는다", () => {
    const randomInt = seededRandomInt(9);
    for (let i = 0; i < 300; i++) {
      const games = pickGames(pools, TUNED, randomInt);
      assert.equal(games.length, GAMES_PER_RUN);
      assert.equal(new Set(games.map((game) => game.balls.map((ball) => ball.number).join(","))).size, GAMES_PER_RUN);
    }
  });

  it("난수가 한쪽으로 치우쳐 같은 줄만 나와도 멈추지 않는다", () => {
    const games = pickGames(pools, TUNED, () => 0, 3);
    assert.equal(games.length, 3);
  });
});
