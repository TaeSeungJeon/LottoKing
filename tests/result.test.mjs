import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { checkLine } from "../docs/js/result.js";

/** 1252회: 9 19 23 28 33 44 + 보너스 43 */
const DRAW = {
  round: 1252,
  date: "2026-11-28",
  numbers: [9, 19, 23, 28, 33, 44],
  bonus: 43,
  prizes: [1759099758, 55844437, 1266451, 50000, 5000],
};

/** @param {import("../docs/js/result.js").LineResult} result */
const hitNumbers = (result) => result.balls.filter((ball) => ball.hit).map((ball) => ball.number);

describe("저장한 번호 결과 확인", () => {
  it("6개 모두 맞으면 1등이다", () => {
    const result = checkLine([9, 19, 23, 28, 33, 44], DRAW);
    assert.equal(result.rank, 1);
    assert.equal(result.prize, 1759099758);
    assert.deepEqual(hitNumbers(result), [9, 19, 23, 28, 33, 44]);
  });

  it("5개 + 보너스면 2등이고, 보너스 공도 맞은 공으로 켜진다", () => {
    const result = checkLine([9, 19, 23, 28, 33, 43], DRAW);
    assert.equal(result.rank, 2);
    assert.equal(result.matched, 5);
    assert.equal(result.prize, 55844437);
    assert.deepEqual(result.balls[5], { number: 43, hit: true, bonus: true });
    assert.equal(result.balls.filter((ball) => ball.bonus).length, 1);
  });

  it("5개만 맞으면 3등이다", () => {
    const result = checkLine([1, 9, 19, 23, 28, 33], DRAW);
    assert.equal(result.rank, 3);
    assert.equal(result.prize, 1266451);
    assert.deepEqual(hitNumbers(result), [9, 19, 23, 28, 33]);
  });

  it("4개는 4등, 3개는 5등이다", () => {
    assert.deepEqual([checkLine([1, 2, 9, 19, 23, 28], DRAW).rank, checkLine([1, 2, 9, 19, 23, 28], DRAW).prize], [4, 50000]);
    assert.deepEqual([checkLine([1, 2, 3, 9, 19, 23], DRAW).rank, checkLine([1, 2, 3, 9, 19, 23], DRAW).prize], [5, 5000]);
  });

  it("2개 이하는 미당첨이고 금액은 0원이다. 맞은 공은 그래도 켜진다", () => {
    const result = checkLine([1, 2, 3, 4, 9, 44], DRAW);
    assert.equal(result.rank, 0);
    assert.equal(result.prize, 0);
    assert.deepEqual(hitNumbers(result), [9, 44]);
    assert.equal(checkLine([1, 2, 3, 4, 5, 6], DRAW).rank, 0);
  });

  it("보너스 번호는 2등을 가를 때만 쓰인다", () => {
    // 4개 + 보너스는 4등이고 보너스 공은 꺼진다.
    const fourth = checkLine([1, 9, 19, 23, 28, 43], DRAW);
    assert.equal(fourth.rank, 4);
    assert.deepEqual(fourth.balls[5], { number: 43, hit: false, bonus: false });
    // 2개 + 보너스는 미당첨이다.
    assert.equal(checkLine([1, 2, 3, 9, 19, 43], DRAW).rank, 0);
  });

  it("회차에 금액이 없으면 당첨 금액은 null 이다", () => {
    const { prizes, ...withoutPrizes } = DRAW;
    assert.equal(prizes.length, 5);
    assert.equal(checkLine([1, 2, 3, 9, 19, 23], withoutPrizes).prize, null);
    assert.equal(checkLine([1, 2, 3, 4, 5, 6], withoutPrizes).prize, 0);
  });

  it("공 순서는 저장한 순서 그대로다", () => {
    const numbers = [3, 9, 17, 23, 40, 45];
    assert.deepEqual(
      checkLine(numbers, DRAW).balls.map((ball) => ball.number),
      numbers,
    );
  });
});
