import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createRandomInt } from "../docs/js/random.js";

/**
 * 정해 둔 값을 차례로 내놓는 가짜 crypto.
 * @param {number[]} values
 */
function fakeCrypto(values) {
  let index = 0;
  return {
    getRandomValues(/** @type {Uint32Array} */ buffer) {
      buffer[0] = values[index++ % values.length];
      return buffer;
    },
    get used() {
      return index;
    },
  };
}

describe("난수", () => {
  it("0 이상 n 미만의 정수를 돌려준다", () => {
    const randomInt = createRandomInt();
    for (const n of [1, 2, 6, 45, 1000]) {
      for (let i = 0; i < 500; i++) {
        const value = randomInt(n);
        assert.ok(Number.isInteger(value) && value >= 0 && value < n);
      }
    }
  });

  it("치우침이 생기는 끝 구간의 값은 버리고 다시 뽑는다", () => {
    // n = 3 이면 2^32 = 3 * 1431655765 + 1 이라 마지막 값 하나(4294967295)는 버려야 한다.
    const source = fakeCrypto([0xffffffff, 0xffffffff, 7]);
    assert.equal(createRandomInt(source)(3), 1);
    assert.equal(source.used, 3);
  });

  it("고르게 나온다", () => {
    const randomInt = createRandomInt();
    const counts = Array.from({ length: 6 }, () => 0);
    const runs = 60000;
    for (let i = 0; i < runs; i++) counts[randomInt(6)] += 1;
    for (const count of counts) assert.ok(Math.abs(count / runs - 1 / 6) < 0.01);
  });

  it("잘못된 범위는 오류다", () => {
    const randomInt = createRandomInt();
    for (const bad of [0, -1, 1.5, NaN, 2 ** 32 + 1]) assert.throws(() => randomInt(bad), RangeError);
  });

  it("안전한 난수가 없는 환경이면 만들 때 알려 준다", () => {
    assert.throws(() => createRandomInt(/** @type {any} */ ({})), /난수/);
  });
});
