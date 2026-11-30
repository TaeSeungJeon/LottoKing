/**
 * 난수.
 * Math.random 대신 crypto.getRandomValues 를 쓰고,
 * 나머지 연산으로 생기는 치우침은 버리고 다시 뽑는 방식(rejection sampling)으로 없앤다.
 */

const UINT32_RANGE = 0x100000000;

/**
 * @param {Pick<Crypto, "getRandomValues">} [cryptoSource]
 * @returns {(n: number) => number} 0 이상 n 미만의 정수를 고르게 돌려주는 함수
 */
export function createRandomInt(cryptoSource = globalThis.crypto) {
  if (!cryptoSource || typeof cryptoSource.getRandomValues !== "function") {
    throw new Error("이 브라우저는 안전한 난수를 지원하지 않습니다");
  }
  const buffer = new Uint32Array(1);

  return function randomInt(n) {
    if (!Number.isInteger(n) || n < 1 || n > UINT32_RANGE) {
      throw new RangeError(`randomInt 범위가 잘못됐습니다: ${n}`);
    }
    // n 의 배수가 되는 가장 큰 구간만 쓴다. 그 밖의 값은 버린다.
    const limit = UINT32_RANGE - (UINT32_RANGE % n);
    let value;
    do {
      cryptoSource.getRandomValues(buffer);
      value = buffer[0];
    } while (value >= limit);
    return value % n;
  };
}
