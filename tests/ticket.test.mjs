import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseTicketQr } from "../docs/js/ticket.js";

// 실제 용지 QR 예시 (끝의 %EF%BB%BF 는 복사하다 붙은 BOM)
const REAL_1033 =
  "https://m.dhlottery.co.kr/qr.do?method=winQr&v=1033q031115203544q052330344344q030913314245q132432333738q0406151823261904598894%EF%BB%BF";
const GAMES_1033 = [
  [3, 11, 15, 20, 35, 44],
  [5, 23, 30, 34, 43, 44],
  [3, 9, 13, 31, 42, 45],
  [13, 24, 32, 33, 37, 38],
  [4, 6, 15, 18, 23, 26],
];

describe("로또 용지 QR 해석", () => {
  it("회차 · 줄마다 번호 6개 · 일련번호를 꺼낸다", () => {
    assert.deepEqual(parseTicketQr(REAL_1033), { round: 1033, games: GAMES_1033, serial: "1904598894" });
  });

  it("줄 앞 영문자가 q 가 아니어도 읽는다 (s · m 등)", () => {
    const text = "http://m.dhlottery.co.kr/qr.do?method=winQr&v=1046s010710142035s223536394244m071318242832s070915222337s0114152324361274724593";
    const ticket = parseTicketQr(text);
    assert.equal(ticket?.round, 1046);
    assert.equal(ticket?.games.length, 5);
    assert.deepEqual(ticket?.games[2], [7, 13, 18, 24, 28, 32]);
    assert.equal(ticket?.serial, "1274724593");
  });

  it("앞을 0으로 채운 회차와 줄 수가 적은 용지도 읽는다", () => {
    const ticket = parseTicketQr("https://m.dhlottery.co.kr/qr.do?method=winQr&v=0949q142135364044q0309133142451904598894");
    assert.deepEqual(ticket, {
      round: 949,
      games: [
        [14, 21, 35, 36, 40, 44],
        [3, 9, 13, 31, 42, 45],
      ],
      serial: "1904598894",
    });
  });

  it("주소 앞의 https:// 가 없거나 앞뒤에 공백이 있어도 읽는다", () => {
    const ticket = parseTicketQr("  m.dhlottery.co.kr/qr.do?method=winQr&v=1254q010203040506 \n");
    assert.deepEqual(ticket, { round: 1254, games: [[1, 2, 3, 4, 5, 6]], serial: null });
  });

  it("용지 순서와 상관없이 번호는 작은 순으로 정리한다", () => {
    const ticket = parseTicketQr("https://dhlottery.co.kr/?v=1254q450102030405");
    assert.deepEqual(ticket?.games, [[1, 2, 3, 4, 5, 45]]);
  });

  it("동행복권 주소가 아니면 읽지 않는다", () => {
    for (const text of [
      "https://example.com/qr.do?v=1033q031115203544",
      "https://m.dhlottery.co.kr.evil.example/qr.do?v=1033q031115203544",
      "https://notdhlottery.co.kr/?v=1033q031115203544",
      "1033q031115203544",
      "안녕하세요",
      "",
    ]) {
      assert.equal(parseTicketQr(text), null, text);
    }
  });

  it("번호가 이상하면 읽지 않는다", () => {
    const base = "https://m.dhlottery.co.kr/qr.do?method=winQr&v=1254";
    for (const v of [
      "q010203040546", // 46
      "q000203040506", // 00
      "q010203040505", // 한 줄 안에 같은 번호
      "q01020304050", // 11자리
      "", // 줄 없음
      "q010203040506x", // 끝에 이상한 글자
    ]) {
      assert.equal(parseTicketQr(base + v), null, v);
    }
    assert.equal(parseTicketQr("https://m.dhlottery.co.kr/?v=0000q010203040506"), null); // 0회
    assert.equal(parseTicketQr("https://m.dhlottery.co.kr/?method=winQr"), null); // v 없음
  });

  it("글자가 아니거나 너무 길면 읽지 않는다", () => {
    assert.equal(parseTicketQr(null), null);
    assert.equal(parseTicketQr(1254), null);
    assert.equal(parseTicketQr(`${REAL_1033}&x=${"1".repeat(600)}`), null);
  });
});
