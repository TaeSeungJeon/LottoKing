/**
 * 로또 용지 QR 해석 (순수 계산).
 *
 * 용지 QR 에는 동행복권 당첨 확인 주소가 들어 있다. 공식 명세는 없어 실제 용지 예시에 맞췄다.
 *   https://m.dhlottery.co.kr/qr.do?method=winQr&v=1033q031115203544q052330344344…1904598894
 *   v = 회차 4자리 + (영문자 1개 + 번호 6개 × 2자리) × 줄 수(1~5) + 일련번호 숫자
 * 줄 앞 영문자는 용지마다 q · s · m 등으로 다르다. 뜻이 확인되지 않아 쓰지 않는다.
 */

import { GAMES_PER_RUN, NUMBER_MAX, NUMBER_MIN, NUMBERS_PER_GAME } from "./rules.js";

/**
 * @typedef {{ round: number, games: number[][], serial: string | null }} Ticket
 *   round: 회차, games: 줄마다 번호 6개(오름차순, 1~5줄), serial: 용지 일련번호(없으면 null)
 */

/** 용지 한 장에 들어가는 최대 줄 수 */
export const MAX_TICKET_GAMES = GAMES_PER_RUN;

const V_PATTERN = new RegExp(`^(\\d{4})((?:[a-z]\\d{${NUMBERS_PER_GAME * 2}}){1,${MAX_TICKET_GAMES}})(?:[a-z]?(\\d{1,20}))?$`, "i");
const GAME_PATTERN = new RegExp(`[a-z](\\d{${NUMBERS_PER_GAME * 2}})`, "gi");

/**
 * QR 에서 읽은 글자에서 v 값을 꺼낸다. 동행복권 주소가 아니면 null.
 * @param {string} text
 */
function extractV(text) {
  for (const candidate of [text, `https://${text}`]) {
    let url;
    try {
      url = new URL(candidate);
    } catch {
      continue;
    }
    const host = url.hostname.toLowerCase();
    if (host !== "dhlottery.co.kr" && !host.endsWith(".dhlottery.co.kr")) return null;
    return url.searchParams.get("v");
  }
  return null;
}

/**
 * 로또 용지 QR 글자를 회차와 번호로 바꾼다.
 * @param {unknown} text QR 에서 읽은 글자
 * @returns {Ticket | null} 로또 용지 QR 이 아니거나 번호가 이상하면 null
 */
export function parseTicketQr(text) {
  if (typeof text !== "string" || text.length > 500) return null;
  const value = extractV(text.trim());
  if (!value) return null;
  // 복사 과정에서 붙는 BOM · 공백 따위는 버린다.
  const match = V_PATTERN.exec(value.replace(/[^0-9a-z]/gi, ""));
  if (!match) return null;

  const round = Number(match[1]);
  if (round < 1) return null;

  /** @type {number[][]} */
  const games = [];
  for (const [, digits] of match[2].matchAll(GAME_PATTERN)) {
    const numbers = Array.from({ length: NUMBERS_PER_GAME }, (_, i) => Number(digits.slice(i * 2, i * 2 + 2)));
    if (numbers.some((n) => n < NUMBER_MIN || n > NUMBER_MAX)) return null;
    if (new Set(numbers).size !== NUMBERS_PER_GAME) return null;
    games.push(numbers.sort((a, b) => a - b));
  }
  return { round, games, serial: match[3] ? match[3] : null };
}
