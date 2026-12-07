/**
 * 저장한 번호 한 줄을 추첨 결과와 맞춰 보는 순수 계산.
 *
 * 등수: 1등 6개 · 2등 5개 + 보너스 · 3등 5개 · 4등 4개 · 5등 3개 · 그 밖은 미당첨.
 * 보너스 번호는 2등을 가를 때만 쓰인다.
 */

/**
 * @typedef {import("./draws.js").Draw} Draw
 * @typedef {{ number: number, hit: boolean, bonus: boolean }} CheckedBall
 *   hit: 당첨번호와 맞은 공, bonus: 2등을 만든 보너스 번호
 * @typedef {{ rank: number, matched: number, prize: number | null, balls: CheckedBall[] }} LineResult
 *   rank: 1~5등, 미당첨이면 0 · matched: 맞은 개수(보너스 빼고) ·
 *   prize: 한 게임 당첨금(원). 미당첨이면 0, 회차에 금액이 없으면 null
 */

/**
 * @param {ReadonlyArray<number>} numbers 저장한 번호 6개
 * @param {Draw} draw 그 회차 추첨 결과
 * @returns {LineResult}
 */
export function checkLine(numbers, draw) {
  const winning = new Set(draw.numbers);
  const matched = numbers.filter((number) => winning.has(number)).length;
  const bonusMatched = numbers.includes(draw.bonus);

  let rank = 0;
  if (matched === 6) rank = 1;
  else if (matched === 5) rank = bonusMatched ? 2 : 3;
  else if (matched === 4) rank = 4;
  else if (matched === 3) rank = 5;

  const balls = numbers.map((number) => {
    const bonus = rank === 2 && number === draw.bonus;
    return { number, hit: winning.has(number) || bonus, bonus };
  });
  const prize = rank === 0 ? 0 : (draw.prizes?.[rank - 1] ?? null);
  return { rank, matched, prize, balls };
}
