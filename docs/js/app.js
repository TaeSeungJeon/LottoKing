/**
 * LottoKing 화면.
 * 규칙 계산은 rules.js, 회차 데이터는 draws.js, 등수 계산은 result.js, 용지 QR 해석은 ticket.js,
 * 카메라 QR 읽기는 scanner.js 가 맡고 여기서는 화면과 저장만 다룬다.
 * 밖에서 온 값은 글자(textContent)로만 화면에 넣는다.
 */

import {
  drawDateOf,
  estimateLatestRound,
  fetchDrawsAround,
  fetchLatestDraws,
  fetchNewerDraws,
  latestBasis,
  loadBundledDraws,
  mergeDraws,
  recentDraws,
} from "./draws.js";
import { createRandomInt } from "./random.js";
import { checkLine } from "./result.js";
import {
  BANDS,
  DEFAULT_WEIGHTS,
  GAMES_PER_RUN,
  KINDS,
  NUMBER_MAX,
  NUMBER_MIN,
  NUMBERS_PER_GAME,
  bandIndexOf,
  createKindPools,
  pickGames,
  sanitizeWeights,
} from "./rules.js";
import { createScanner, readQrFromPhoto } from "./scanner.js";
import { readJson, storageName, writeJson } from "./storage.js";
import { MAX_TICKET_GAMES, parseTicketQr } from "./ticket.js";

/**
 * @typedef {import("./draws.js").Draw} Draw
 * @typedef {import("./rules.js").Kind} Kind
 * @typedef {import("./rules.js").Weights} Weights
 * @typedef {import("./result.js").LineResult} LineResult
 * @typedef {{ targetRound: number, createdAt: number, games: number[][] }} Run
 *   한 번 뽑은 결과. targetRound: 몇 회 추첨용인지, games: 5줄 × 번호 6개(오름차순)
 * @typedef {Run & { checked: number[] }} Box
 *   저장한 묶음 또는 구매한 로또 한 장. checked: 결과를 확인한 줄 번호(0~4)
 * @typedef {Box & { serial: string | null }} TicketBox
 *   구매한 로또 한 장 (1~5줄). serial: 용지 일련번호 (같은 용지를 두 번 넣지 않게)
 * @typedef {"saved" | "ticket"} BoxKind saved: 뽑아서 저장한 번호, ticket: QR 로 넣은 구매한 로또
 * @typedef {import("./ticket.js").Ticket} Ticket
 */

const STORE = {
  draws: "draws:v1",
  weights: "weights:v1",
  run: "run:v2",
  saved: "saved:v1",
  results: "results:v1",
  tickets: "tickets:v1",
};
/** 저장해 둘 수 있는 묶음(5줄) 수 */
const MAX_SAVED = 30;
/** 넣어 둘 수 있는 구매한 로또 수 */
const MAX_TICKETS = 60;
/** @type {Record<Kind, string>} 확률 설정에 보이는 이름 */
const KIND_LABEL = { near: "근접", fresh: "처음", same: "동일" };
const GAME_LABELS = "ABCDE";
const WEEKDAYS = "일월화수목금토";

// 굴러 들어오는 시간. style.css 의 --roll-ms 와 맞춘다.
const ROLL_MS = 720;
const ROW_STAGGER_MS = 110;
const BALL_STAGGER_MS = 55;
/** 화면을 다시 볼 때 이만큼 지났으면 새 회차를 다시 확인한다 */
const RESYNC_AFTER_MS = 30 * 60 * 1000;
const CHECK_LABEL = "결과 확인";
/** 결과 확인 버튼에 띄운 알림(추첨 전 등)을 되돌리는 시간 */
const FLASH_MS = 1800;

/**
 * @template {HTMLElement} T
 * @param {string} id
 * @returns {T}
 */
function byId(id) {
  const element = document.getElementById(id);
  if (!element) throw new Error(`화면 요소가 없습니다: #${id}`);
  return /** @type {T} */ (element);
}

const ui = {
  targetRound: byId("targetRound"),
  targetDate: byId("targetDate"),
  basisText: byId("basisText"),
  syncChip: byId("syncChip"),
  refreshBtn: /** @type {HTMLButtonElement} */ (byId("refreshBtn")),
  games: byId("games"),
  runMeta: byId("runMeta"),
  saveBtn: /** @type {HTMLButtonElement} */ (byId("saveBtn")),
  saved: byId("saved"),
  tickets: byId("tickets"),
  qrBtn: /** @type {HTMLButtonElement} */ (byId("qrBtn")),
  scanner: byId("scanner"),
  scanClose: /** @type {HTMLButtonElement} */ (byId("scanClose")),
  scanCamera: byId("scanCamera"),
  scanVideo: /** @type {HTMLVideoElement} */ (byId("scanVideo")),
  scanMsg: byId("scanMsg"),
  scanPhoto: /** @type {HTMLInputElement} */ (byId("scanPhoto")),
  scanConfirm: byId("scanConfirm"),
  confirmTitle: byId("confirmTitle"),
  confirmSub: byId("confirmSub"),
  confirmLines: byId("confirmLines"),
  confirmNote: byId("confirmNote"),
  confirmRetry: /** @type {HTMLButtonElement} */ (byId("confirmRetry")),
  confirmSave: /** @type {HTMLButtonElement} */ (byId("confirmSave")),
  recentTitle: byId("recentTitle"),
  recent: byId("recent"),
  weightsForm: /** @type {HTMLFormElement} */ (byId("weightsForm")),
  weightsHint: byId("weightsHint"),
  weightsReset: byId("weightsReset"),
  drawBtn: /** @type {HTMLButtonElement} */ (byId("drawBtn")),
  drawLabel: byId("drawLabel"),
  announcer: byId("announcer"),
};

const state = {
  /** @type {Draw[]} 화면에 보여 주는 최근 회차 (회차 오름차순) */
  recent: [],
  /** @type {Draw[] | null} 그중 규칙의 기준이 되는 회차 */
  basis: null,
  /** @type {import("./rules.js").KindPools | null} 기준 회차로 나눈 분류별 번호 */
  pools: null,
  /** @type {Weights} */
  weights: { ...DEFAULT_WEIGHTS },
  /** @type {Run | null} 지금 화면에 있는 5줄 */
  run: null,
  /** @type {Box[]} 저장해 둔 묶음들 (최근에 저장한 것이 앞) */
  saved: [],
  /** @type {TicketBox[]} QR 로 넣은 구매한 로또 (최근에 넣은 것이 앞) */
  tickets: [],
  /** @type {Ticket | null} QR 스캔 화면에서 저장을 기다리는 용지 */
  scanned: null,
  /** @type {Draw[]} 저장한 줄의 결과를 확인한 회차 (당첨금 포함). 최근 회차 목록에서 밀려나도 남겨 둔다 */
  results: [],
  /** @type {Map<number, Promise<Draw | null>>} 지금 동행복권에서 받아 오는 회차 */
  pending: new Map(),
  rolling: false,
  syncing: false,
  lastSyncAt: 0,
};

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

/** @type {((n: number) => number) | null} */
let randomInt = null;
try {
  randomInt = createRandomInt();
} catch (error) {
  console.error(error);
}

// ── 작은 도구 ────────────────────────────────────────────

/**
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 */
function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

/** @param {number} number */
const bandClass = (number) => BANDS[bandIndexOf(number)].id;

/** @param {string} isoDate YYYY-MM-DD */
function parseIsoDate(isoDate) {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

/** @param {number} timeMs */
function formatStamp(timeMs) {
  const date = new Date(timeMs);
  const two = (/** @type {number} */ n) => String(n).padStart(2, "0");
  return `${date.getMonth() + 1}.${date.getDate()} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** @param {number} round */
function formatDrawDay(round) {
  const date = parseIsoDate(drawDateOf(round));
  return `${date.getUTCMonth() + 1}월 ${date.getUTCDate()}일(${WEEKDAYS[date.getUTCDay()]})`;
}

/**
 * @param {number} round
 * @returns {string} 예: 12.12(토)
 */
function formatShortDay(round) {
  const date = parseIsoDate(drawDateOf(round));
  return `${date.getUTCMonth() + 1}.${date.getUTCDate()}(${WEEKDAYS[date.getUTCDay()]})`;
}

/** @param {number} won */
const formatWon = (won) => `${won.toLocaleString("ko-KR")}원`;

/** @param {number} rank 0 이면 미당첨 */
const rankText = (rank) => (rank > 0 ? `${rank}등` : "미당첨");

/** 다음에 추첨할 회차. 회차 정보가 없으면 null */
function nextRound() {
  return state.basis ? state.basis[state.basis.length - 1].round + 1 : null;
}

/** @param {unknown} n */
const isLottoNumber = (n) => typeof n === "number" && Number.isInteger(n) && n >= NUMBER_MIN && n <= NUMBER_MAX;

/**
 * 저장돼 있던 결과를 검사한다. 조금이라도 이상하면 버린다.
 * @param {unknown} value
 * @returns {Run | null}
 */
function parseRun(value) {
  if (value === null || typeof value !== "object") return null;
  const { targetRound, createdAt, games } = /** @type {Record<string, unknown>} */ (value);
  if (typeof targetRound !== "number" || !Number.isInteger(targetRound) || targetRound < 1) return null;
  if (typeof createdAt !== "number" || !Number.isFinite(createdAt)) return null;
  if (!Array.isArray(games) || games.length !== GAMES_PER_RUN) return null;

  const cleanGames = games.map(parseGame);
  if (cleanGames.some((game) => game === null)) return null;
  return { targetRound, createdAt, games: /** @type {number[][]} */ (cleanGames) };
}

/**
 * 한 줄(번호 6개, 오름차순, 겹침 없음)을 검사해 복사본을 돌려준다.
 * @param {unknown} game
 * @returns {number[] | null}
 */
function parseGame(game) {
  if (!Array.isArray(game) || game.length !== NUMBERS_PER_GAME) return null;
  if (!game.every(isLottoNumber)) return null;
  if (game.some((n, i) => i > 0 && game[i - 1] >= n)) return null;
  return [...game];
}

// ── 그리기 ───────────────────────────────────────────────

function renderHeader() {
  const basis = state.basis;
  if (!basis) {
    ui.targetRound.textContent = "로또 번호 뽑기";
    ui.targetDate.textContent = "";
    ui.basisText.textContent = "회차 정보를 불러오지 못했어요. 오른쪽 위 버튼으로 다시 확인해 주세요.";
    return;
  }
  const last = basis[basis.length - 1];
  const nextDraw = parseIsoDate(last.date);
  nextDraw.setUTCDate(nextDraw.getUTCDate() + 7);
  ui.targetRound.textContent = `${last.round + 1}회`;
  ui.targetDate.textContent = `${nextDraw.getUTCMonth() + 1}월 ${nextDraw.getUTCDate()}일(${WEEKDAYS[nextDraw.getUTCDay()]}) 추첨용`;
  ui.basisText.textContent = `${last.round}회까지 반영`;
}

/**
 * @param {"loading" | "ok" | "warn"} stateName
 * @param {string} text
 */
function renderSync(stateName, text) {
  ui.syncChip.dataset.state = stateName;
  ui.syncChip.textContent = text;
}

/**
 * @param {number | null} number null 이면 빈 자리
 * @param {number} delayMs
 * @param {boolean} animate
 */
function ballElement(number, delayMs, animate) {
  const ball = number === null ? el("span", "ball ball-empty") : el("span", `ball ${bandClass(number)}`, String(number));
  ball.setAttribute("aria-hidden", "true");
  if (number !== null && animate) {
    ball.style.setProperty("--delay", `${delayMs}ms`);
    ball.classList.add("roll");
  }
  return ball;
}

/** @param {{ animate?: boolean }} [options] */
function renderRun({ animate = false } = {}) {
  const run = state.run;
  const rows = Array.from({ length: GAMES_PER_RUN }, (_, rowIndex) => {
    const numbers = run ? run.games[rowIndex] : null;
    const row = el("li", "game");
    if (numbers) row.setAttribute("aria-label", `${GAME_LABELS[rowIndex]}줄: ${numbers.join(", ")}`);
    const label = el("span", "game-label", GAME_LABELS[rowIndex]);
    label.setAttribute("aria-hidden", "true");
    row.append(label);
    for (let colIndex = 0; colIndex < NUMBERS_PER_GAME; colIndex++) {
      const delayMs = rowIndex * ROW_STAGGER_MS + colIndex * BALL_STAGGER_MS;
      row.append(ballElement(numbers ? numbers[colIndex] : null, delayMs, animate));
    }
    return row;
  });
  ui.games.replaceChildren(...rows);
  renderSaveButton();
  renderRunMeta();
  renderDrawButton();
}

function renderRunMeta() {
  const run = state.run;
  ui.runMeta.classList.remove("stale");
  if (!randomInt) {
    ui.runMeta.textContent = "이 브라우저에서는 번호를 뽑을 수 없어요. 최신 브라우저로 열어 주세요.";
    return;
  }
  if (!run) {
    ui.runMeta.textContent = `아래 버튼을 누르면 ${GAMES_PER_RUN}줄(${GAMES_PER_RUN}천 원어치)이 굴러 나와요`;
    return;
  }
  const target = nextRound();
  if (target !== null && run.targetRound < target) {
    ui.runMeta.classList.add("stale");
    ui.runMeta.textContent = `지난 ${run.targetRound}회용으로 뽑은 번호예요. 다시 뽑아 주세요.`;
    return;
  }
  ui.runMeta.textContent = `${run.targetRound}회용 · ${formatStamp(run.createdAt)}에 뽑았어요`;
}

function renderDrawButton() {
  const ready = Boolean(state.pools && randomInt);
  ui.drawBtn.disabled = state.rolling || !ready;
  ui.drawBtn.classList.toggle("rolling", state.rolling);
  ui.drawLabel.textContent = state.rolling ? "댕구르르…" : state.run ? "다시 뽑기" : "번호 뽑기";
}

function renderRecent() {
  const rows = [...state.recent].reverse().map((draw) => {
    const row = el("li");
    const [, month, day] = draw.date.split("-");
    const round = el("span", "recent-round", `${draw.round}회`);
    round.append(el("small", "", `${Number(month)}.${Number(day)} 추첨`));
    const balls = el("span", "recent-balls");
    for (const number of draw.numbers) balls.append(el("span", `mini ${bandClass(number)}`, String(number)));
    const bonus = el("span", `mini bonus ${bandClass(draw.bonus)}`, String(draw.bonus));
    bonus.title = "보너스 번호";
    balls.append(el("span", "recent-plus", "+"), bonus);
    row.append(round, balls);
    return row;
  });
  ui.recentTitle.textContent = rows.length > 0 ? `최근 ${rows.length}회차 당첨번호` : "최근 당첨번호";
  ui.recent.replaceChildren(...rows);
}

function renderSaveButton() {
  const saved = isRunSaved();
  ui.saveBtn.disabled = !state.run || saved;
  ui.saveBtn.textContent = saved ? "저장됨" : "저장";
}

/**
 * 저장한 번호 묶음과 구매한 로또를 그린다. 묶음마다 − 버튼으로 뺄 수 있고, 줄마다 결과를 확인할 수 있다.
 * @param {BoxKind} kind
 */
function renderBoxes(kind) {
  const boxes = boxList(kind).map((item) => {
    const box = el("article", kind === "ticket" ? "saved-box ticket-box" : "saved-box");
    box.dataset.box = String(item.createdAt);
    const head = el("header", "saved-head");
    const title =
      kind === "ticket"
        ? el("h3", "", `구매한 ${item.targetRound}회 로또`)
        : el("h3", "", `저장된 ${item.targetRound}회차 추첨 번호`);
    title.append(el("small", "", kind === "ticket" ? `${formatShortDay(item.targetRound)} 추첨` : formatStamp(item.createdAt)));
    const remove = el("button", "minus-btn", "−");
    remove.setAttribute("type", "button");
    remove.setAttribute(
      "aria-label",
      kind === "ticket" ? `구매한 ${item.targetRound}회 로또 빼기` : `저장된 ${item.targetRound}회차 번호 빼기`,
    );
    remove.addEventListener("click", () => removeBox(kind, item.createdAt));
    head.append(title, remove);

    const list = el("ol", "saved-games");
    item.games.forEach((_, index) => list.append(boxLine(kind, item, index)));
    box.append(head, list);
    return box;
  });
  boxContainer(kind).replaceChildren(...boxes);
}

/**
 * 결과 확인 전의 줄 모양: [A] 공 6개. (구매 확인 화면에서도 쓴다)
 * @param {number[]} numbers
 * @param {number} index
 */
function plainLine(numbers, index) {
  const letter = GAME_LABELS[index];
  const row = el("li", "saved-line");
  row.setAttribute("aria-label", `${letter}줄: ${numbers.join(", ")}`);
  const head = el("span", "line-head");
  head.setAttribute("aria-hidden", "true");
  head.append(el("span", "game-label", letter));
  const balls = el("span", "line-balls");
  balls.setAttribute("aria-hidden", "true");
  for (const number of numbers) balls.append(el("span", `mini ${bandClass(number)}`, String(number)));
  row.append(head, balls);
  return row;
}

/**
 * 묶음의 줄 하나.
 * 확인 전: [A] 공 6개 [결과 확인]
 * 확인 후: [등수/미당첨] 맞은 공만 제 색, 나머지는 회색 [당첨금]
 * @param {BoxKind} kind
 * @param {Box} item
 * @param {number} index 0~4
 * @param {boolean} [reveal] 방금 확인한 줄이면 true (공이 하나씩 켜지고 꺼진다)
 */
function boxLine(kind, item, index, reveal = false) {
  const numbers = item.games[index];
  const letter = GAME_LABELS[index];
  const draw = shownDraw(item, index);

  if (!draw) {
    const row = plainLine(numbers, index);
    row.dataset.line = lineKey(kind, item.createdAt, index);
    const button = el("button", "check-btn", CHECK_LABEL);
    button.setAttribute("type", "button");
    button.setAttribute("aria-label", `${letter}줄 ${item.targetRound}회 결과 확인`);
    button.addEventListener("click", () => openResult(kind, item.createdAt, index));
    row.append(button);
    return row;
  }

  const row = el("li", "saved-line");
  row.dataset.line = lineKey(kind, item.createdAt, index);
  const head = el("span", "line-head");
  head.setAttribute("aria-hidden", "true");
  const balls = el("span", "line-balls");
  balls.setAttribute("aria-hidden", "true");
  const result = checkLine(numbers, draw);
  row.classList.add(result.rank > 0 ? "win" : "lose");
  if (reveal) row.classList.add("reveal");
  row.setAttribute("aria-label", resultSentence(letter, result));
  head.append(el("span", `rank rank-${result.rank}`, rankText(result.rank)));
  result.balls.forEach((ball, i) => {
    const look = ball.hit ? (ball.bonus ? "hit bonus-hit" : "hit") : "off";
    const mini = el("span", `mini ${bandClass(ball.number)} ${look}`, String(ball.number));
    if (ball.bonus) mini.title = "보너스 번호";
    mini.style.setProperty("--i", String(i));
    balls.append(mini);
  });
  const prize = el("span", "prize", result.prize === null ? "—" : formatWon(result.prize));
  prize.setAttribute("aria-hidden", "true");
  row.append(head, balls, prize);
  return row;
}

/**
 * 화면 읽기 프로그램에 읽어 줄 결과 한 줄.
 * @param {string} letter
 * @param {LineResult} result
 */
function resultSentence(letter, result) {
  const hits = result.balls.filter((ball) => ball.hit).map((ball) => (ball.bonus ? `${ball.number}(보너스)` : String(ball.number)));
  const money = result.rank > 0 && result.prize !== null ? `, 당첨금 ${formatWon(result.prize)}` : "";
  return `${letter}줄 ${rankText(result.rank)}. 맞은 번호 ${hits.length > 0 ? hits.join(", ") : "없음"}${money}`;
}

/** @param {BoxKind} kind */
const boxList = (kind) => (kind === "ticket" ? state.tickets : state.saved);

/** @param {BoxKind} kind */
const boxContainer = (kind) => (kind === "ticket" ? ui.tickets : ui.saved);

/**
 * @param {BoxKind} kind
 * @param {number} createdAt
 * @returns {Box | undefined}
 */
const findBox = (kind, createdAt) => boxList(kind).find((item) => item.createdAt === createdAt);

/**
 * @param {BoxKind} kind
 * @returns {boolean} 저장했으면 true
 */
const storeBoxes = (kind) => writeJson(kind === "ticket" ? STORE.tickets : STORE.saved, boxList(kind));

/**
 * @param {BoxKind} kind
 * @param {number} createdAt
 * @param {number} index
 */
const lineKey = (kind, createdAt, index) => `${kind}-${createdAt}-${index}`;

/**
 * @param {BoxKind} kind
 * @param {number} createdAt
 * @param {number} index
 * @returns {HTMLElement | null}
 */
const lineElement = (kind, createdAt, index) =>
  boxContainer(kind).querySelector(`[data-line="${lineKey(kind, createdAt, index)}"]`);

/**
 * 결과를 확인해 둔 회차 (당첨금이 있는 것만).
 * @param {number} round
 */
const checkedDraw = (round) => state.results.find((draw) => draw.round === round && draw.prizes) ?? null;

/**
 * 받아 오지 않고 바로 쓸 수 있는 회차 결과 (확인해 둔 것 또는 최근 회차, 당첨금이 있는 것만).
 * @param {number} round
 */
const knownDraw = (round) => checkedDraw(round) ?? state.recent.find((draw) => draw.round === round && draw.prizes) ?? null;

/**
 * 결과 모양으로 보여 줄 줄이면 그 회차 결과, 아니면 null.
 * checked 에 줄 번호가 있어도 그 회차 결과가 저장돼 있지 않으면(다른 탭이 지웠거나 저장이 반만 됐을 때) null 이다.
 * 이때 줄은 다시 "결과 확인" 버튼으로 나오고, 누르면 결과를 다시 받아 온다.
 * @param {Box} item
 * @param {number} index
 */
const shownDraw = (item, index) => (item.checked.includes(index) ? checkedDraw(item.targetRound) : null);

/**
 * 저장돼 있던 묶음 목록을 검사한다. 이상한 묶음과 겹치는 묶음은 버린다.
 * @param {unknown} value
 * @returns {Box[]}
 */
function parseSaved(value) {
  if (!Array.isArray(value)) return [];
  /** @type {Box[]} */
  const list = [];
  for (const item of value) {
    const run = parseRun(item);
    if (!run || list.some((kept) => kept.createdAt === run.createdAt)) continue;
    list.push({ ...run, checked: parseChecked(/** @type {Record<string, unknown>} */ (item).checked, run.games.length) });
  }
  return list.slice(0, MAX_SAVED);
}

/**
 * 저장돼 있던 구매한 로또 목록을 검사한다. 이상한 것과 겹치는 것은 버린다.
 * @param {unknown} value
 * @returns {TicketBox[]}
 */
function parseTickets(value) {
  if (!Array.isArray(value)) return [];
  /** @type {TicketBox[]} */
  const list = [];
  for (const item of value) {
    if (item === null || typeof item !== "object") continue;
    const { targetRound, createdAt, games, serial, checked } = /** @type {Record<string, unknown>} */ (item);
    if (typeof targetRound !== "number" || !Number.isInteger(targetRound) || targetRound < 1) continue;
    if (typeof createdAt !== "number" || !Number.isFinite(createdAt)) continue;
    if (!Array.isArray(games) || games.length < 1 || games.length > MAX_TICKET_GAMES) continue;
    const cleanGames = games.map(parseGame);
    if (cleanGames.some((game) => game === null)) continue;
    const cleanSerial = serial === undefined || serial === null ? null : serial;
    if (cleanSerial !== null && (typeof cleanSerial !== "string" || !/^\d{1,20}$/.test(cleanSerial))) continue;
    if (list.some((kept) => kept.createdAt === createdAt)) continue;
    list.push({
      targetRound,
      createdAt,
      games: /** @type {number[][]} */ (cleanGames),
      serial: cleanSerial,
      checked: parseChecked(checked, games.length),
    });
  }
  return list.slice(0, MAX_TICKETS);
}

/**
 * @param {unknown} value
 * @param {number} lineCount 묶음의 줄 수
 * @returns {number[]} 결과를 확인한 줄 번호 (오름차순, 겹침 없음)
 */
function parseChecked(value, lineCount) {
  if (!Array.isArray(value)) return [];
  const valid = value.filter((index) => Number.isInteger(index) && index >= 0 && index < lineCount);
  return [...new Set(valid)].sort((a, b) => a - b);
}

/** @param {Weights | null} weights null 이면 입력이 잘못된 상태 */
function renderWeightsHint(weights) {
  ui.weightsHint.classList.toggle("warn", !weights);
  if (!weights) {
    ui.weightsHint.textContent = "0~100 사이 숫자로 적어 주세요. 셋 다 0이면 안 돼요.";
    return;
  }
  const sum = weights.near + weights.fresh + weights.same;
  if (sum === 100) {
    ui.weightsHint.textContent = "";
    return;
  }
  const parts = KINDS.map((kind) => `${KIND_LABEL[kind]} ${Math.round((weights[kind] / sum) * 100)}%`);
  ui.weightsHint.textContent = `합계가 ${sum}이라 비율대로 ${parts.join(" · ")}로 계산해요.`;
}

/** @param {Kind} kind */
const weightInput = (kind) => /** @type {HTMLInputElement} */ (ui.weightsForm.elements.namedItem(kind));

function fillWeightsForm() {
  for (const kind of KINDS) weightInput(kind).value = String(state.weights[kind]);
  renderWeightsHint(state.weights);
}

// ── 동작 ─────────────────────────────────────────────────

/**
 * 회차 목록을 받아 화면과 규칙 기준을 새로 잡는다.
 * @param {Draw[]} draws
 * @returns {boolean} 규칙에 쓸 만큼 회차가 있으면 true
 */
function applyDraws(draws) {
  const recent = recentDraws(draws);
  const basis = latestBasis(recent);
  if (!basis) {
    if (!state.basis) renderHeader();
    return false;
  }
  state.recent = recent;
  state.basis = basis;
  state.pools = createKindPools(basis);
  renderHeader();
  renderRecent();
  renderRunMeta();
  renderDrawButton();
  return true;
}

/** 동행복권에 새 회차가 있는지 확인하고 있으면 반영한다. */
async function syncDraws() {
  if (state.syncing) return;
  state.syncing = true;
  ui.refreshBtn.classList.add("spinning");
  ui.refreshBtn.disabled = true;
  renderSync("loading", "새 회차 확인 중");
  try {
    const known = state.basis ? state.recent : [];
    const fetched = known.length > 0 ? await fetchNewerDraws(known[known.length - 1].round) : await fetchLatestDraws();
    const hasBasis = fetched.length > 0 ? applyDraws(mergeDraws(known, fetched)) : known.length > 0;
    if (!hasBasis) throw new Error("최근 회차를 찾지 못했습니다");
    if (fetched.length > 0) writeJson(STORE.draws, state.recent);
    state.lastSyncAt = Date.now();
    renderSync("ok", fetched.length > 0 && known.length > 0 ? "새 회차 반영됨" : "최신 회차 확인됨");
  } catch (error) {
    console.warn("새 회차 확인 실패:", error);
    renderSync("warn", state.basis ? "새 회차 확인 실패 · 저장된 회차로 뽑아요" : "회차 확인 실패");
  } finally {
    state.syncing = false;
    ui.refreshBtn.classList.remove("spinning");
    ui.refreshBtn.disabled = false;
  }
}

function drawGames() {
  const target = nextRound();
  if (state.rolling || target === null || !state.pools || !randomInt) return;

  /** @type {Run} */
  const run = {
    targetRound: target,
    createdAt: Date.now(),
    games: pickGames(state.pools, state.weights, randomInt).map((game) => game.balls.map((ball) => ball.number)),
  };
  state.run = run;
  writeJson(STORE.run, run);

  const animate = !reducedMotion.matches;
  state.rolling = animate;
  renderRun({ animate });
  ui.announcer.textContent = `${GAMES_PER_RUN}줄을 뽑았어요. ${run.games.map((numbers, i) => `${GAME_LABELS[i]}줄 ${numbers.join(", ")}`).join(". ")}`;

  if (animate) {
    const totalMs = (GAMES_PER_RUN - 1) * ROW_STAGGER_MS + (NUMBERS_PER_GAME - 1) * BALL_STAGGER_MS + ROLL_MS;
    window.setTimeout(() => {
      state.rolling = false;
      for (const ball of ui.games.querySelectorAll(".roll")) ball.classList.remove("roll");
      renderDrawButton();
    }, totalMs + 80);
  }
}

/** 지금 화면의 5줄이 이미 저장돼 있는지 */
function isRunSaved() {
  const run = state.run;
  return Boolean(run && state.saved.some((item) => item.createdAt === run.createdAt));
}

/**
 * 저장 버튼에 잠깐 알림을 띄운다.
 * @param {string} text
 */
function flashSaveButton(text) {
  ui.saveBtn.textContent = text;
  window.setTimeout(renderSaveButton, 1600);
}

/** 지금 화면의 5줄을 저장 목록 맨 위에 넣는다. */
function saveRun() {
  const run = state.run;
  if (!run || isRunSaved()) return;
  if (state.saved.length >= MAX_SAVED) {
    flashSaveButton(`${MAX_SAVED}개까지만 저장돼요`);
    return;
  }
  const next = [{ ...run, games: run.games.map((numbers) => [...numbers]), checked: [] }, ...state.saved];
  if (!writeJson(STORE.saved, next)) {
    flashSaveButton("저장 실패");
    return;
  }
  state.saved = next;
  renderBoxes("saved");
  renderSaveButton();
}

/**
 * 묶음 하나를 뺀다. 구매한 로또는 다시 넣으려면 용지가 있어야 하니 한 번 더 묻는다.
 * @param {BoxKind} kind
 * @param {number} createdAt 뺄 묶음을 저장한 시각
 */
function removeBox(kind, createdAt) {
  const item = findBox(kind, createdAt);
  if (!item) return;
  if (kind === "ticket" && !window.confirm(`구매한 ${item.targetRound}회 로또를 목록에서 뺄까요?`)) return;
  if (kind === "ticket") state.tickets = state.tickets.filter((ticket) => ticket.createdAt !== createdAt);
  else state.saved = state.saved.filter((saved) => saved.createdAt !== createdAt);
  storeBoxes(kind);
  pruneResults();
  renderBoxes(kind);
  if (kind === "saved") renderSaveButton();
}

/** 확인해 둔 회차 결과 중 이제 쓰는 줄이 없는 회차는 버린다. */
function pruneResults() {
  const rounds = new Set(
    [...state.saved, ...state.tickets].filter((item) => item.checked.length > 0).map((item) => item.targetRound),
  );
  const kept = state.results.filter((draw) => rounds.has(draw.round));
  if (kept.length === state.results.length) return;
  state.results = kept;
  writeJson(STORE.results, kept);
}

/**
 * 결과 확인 버튼에 잠깐 알림을 띄웠다가 되돌린다.
 * @param {BoxKind} kind
 * @param {number} createdAt
 * @param {number} index
 * @param {string} text
 */
function flashCheckButton(kind, createdAt, index, text) {
  const button = lineElement(kind, createdAt, index)?.querySelector(".check-btn");
  if (!(button instanceof HTMLButtonElement)) return;
  button.disabled = true;
  button.textContent = text;
  window.setTimeout(() => {
    if (!button.isConnected) return;
    button.disabled = false;
    button.textContent = CHECK_LABEL;
  }, FLASH_MS);
}

/**
 * 동행복권에서 round 회 앞뒤를 받아 그 회차 결과를 돌려준다. 같은 회차를 동시에 두 번 묻지 않는다.
 * @param {number} round
 * @returns {Promise<Draw | null>} 아직 결과가 안 올라왔으면 null
 */
function loadDraw(round) {
  let request = state.pending.get(round);
  if (!request) {
    request = fetchDrawsAround(round)
      .then((draws) => {
        takeNewerDraws(draws);
        return draws.find((draw) => draw.round === round && draw.prizes) ?? null;
      })
      .finally(() => state.pending.delete(round));
    state.pending.set(round, request);
  }
  return request;
}

/**
 * 받아 온 회차 중 화면에 있는 것보다 새 회차가 있으면 최근 회차에도 반영한다.
 * @param {Draw[]} draws
 */
function takeNewerDraws(draws) {
  if (!state.basis || state.recent.length === 0) return;
  const last = state.recent[state.recent.length - 1].round;
  if (!draws.some((draw) => draw.round > last)) return;
  if (applyDraws(mergeDraws(state.recent, draws))) writeJson(STORE.draws, state.recent);
}

/**
 * 줄 하나의 결과를 연다. 그 회차 결과를 모르면 동행복권에서 받아 온다.
 * 당첨 여부는 사용자가 줄을 열 때만 보여 준다 (먼저 알려 주지 않는다).
 * @param {BoxKind} kind
 * @param {number} createdAt
 * @param {number} index
 */
async function openResult(kind, createdAt, index) {
  const item = findBox(kind, createdAt);
  if (!item || shownDraw(item, index)) return;
  const round = item.targetRound;

  let draw = knownDraw(round);
  if (!draw) {
    if (round > estimateLatestRound()) {
      flashCheckButton(kind, createdAt, index, "추첨 전");
      ui.announcer.textContent = `${round}회는 ${formatDrawDay(round)} 추첨 뒤에 확인할 수 있어요.`;
      return;
    }
    const button = lineElement(kind, createdAt, index)?.querySelector(".check-btn");
    if (button instanceof HTMLButtonElement) {
      button.disabled = true;
      button.textContent = "확인 중";
    }
    try {
      draw = await loadDraw(round);
    } catch (error) {
      console.warn("당첨 결과 받기 실패:", error);
      flashCheckButton(kind, createdAt, index, "다시 시도");
      ui.announcer.textContent = "당첨 결과를 불러오지 못했어요. 잠시 뒤 다시 눌러 주세요.";
      return;
    }
    if (!draw) {
      flashCheckButton(kind, createdAt, index, "발표 전");
      ui.announcer.textContent = `${round}회 결과가 아직 올라오지 않았어요. 잠시 뒤 다시 확인해 주세요.`;
      return;
    }
  }
  showResult(kind, createdAt, index, draw);
}

/**
 * 확인한 줄을 저장해 두고 그 줄을 결과 모양으로 바꾼다.
 * @param {BoxKind} kind
 * @param {number} createdAt
 * @param {number} index
 * @param {Draw} draw
 */
function showResult(kind, createdAt, index, draw) {
  // 받아 오는 동안 묶음을 뺐거나 이미 열었을 수 있다.
  const item = findBox(kind, createdAt);
  if (!item || shownDraw(item, index)) return;
  item.checked = parseChecked([...item.checked, index], item.games.length);
  state.results = mergeDraws(state.results, [draw]);
  storeBoxes(kind);
  writeJson(STORE.results, state.results);

  lineElement(kind, createdAt, index)?.replaceWith(boxLine(kind, item, index, !reducedMotion.matches));
  ui.announcer.textContent = resultSentence(GAME_LABELS[index], checkLine(item.games[index], draw));
}

// ── 구매한 로또 QR 스캔 ─────────────────────────────────────

const scanner = createScanner(ui.scanVideo);

/** 스캔 화면이 열려 있는지 */
const isScannerOpen = () => !ui.scanner.hidden;

/** @param {string} text */
function setScanMessage(text, warn = false) {
  ui.scanMsg.textContent = text;
  ui.scanMsg.classList.toggle("warn", warn);
}

/**
 * 카메라를 쓸 수 없을 때 까닭을 알려 준다.
 * @param {unknown} error
 */
function cameraErrorText(error) {
  const name = error instanceof DOMException || error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "카메라 권한이 꺼져 있어요. 설정에서 카메라를 허용하거나 아래 '사진에서 읽기'를 써 주세요.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") return "카메라를 찾지 못했어요. 아래 '사진에서 읽기'를 써 주세요.";
  if (name === "NotReadableError") return "다른 앱이 카메라를 쓰고 있어요. 그 앱을 닫고 다시 열어 주세요.";
  return "카메라를 켜지 못했어요. 아래 '사진에서 읽기'를 써 주세요.";
}

/** 카메라를 켜고 QR 을 찾기 시작한다. */
async function startCamera() {
  state.scanned = null;
  ui.scanConfirm.hidden = true;
  ui.scanCamera.hidden = false;
  setScanMessage("로또 용지의 QR 코드를 네모 안에 비춰 주세요");
  try {
    await scanner.start(takeQrText);
  } catch (error) {
    console.warn("카메라 켜기 실패:", error);
    if (isScannerOpen() && !state.scanned) setScanMessage(cameraErrorText(error), true);
  }
}

function openScanner() {
  if (isScannerOpen()) return;
  ui.scanner.hidden = false;
  document.body.classList.add("modal-open");
  ui.scanClose.focus();
  startCamera();
}

function closeScanner() {
  if (!isScannerOpen()) return;
  scanner.stop();
  state.scanned = null;
  ui.scanner.hidden = true;
  document.body.classList.remove("modal-open");
  ui.qrBtn.focus();
}

/**
 * QR 에서 읽은 글자를 받는다. 로또 용지면 카메라를 끄고 확인 화면으로 넘어간다.
 * @param {string} text
 * @returns {boolean} 로또 용지라서 그만 읽어도 되면 true
 */
function takeQrText(text) {
  const ticket = parseTicketQr(text);
  if (!ticket) {
    setScanMessage("로또 용지 QR 이 아니에요. 용지에 찍힌 QR 을 비춰 주세요.", true);
    return false;
  }
  scanner.stop();
  showScannedTicket(ticket);
  return true;
}

/**
 * 이미 넣어 둔 용지인지. 일련번호가 있으면 일련번호로, 없으면 회차와 번호로 따진다.
 * @param {Ticket} ticket
 */
function findSameTicket(ticket) {
  return state.tickets.find((kept) => {
    if (kept.targetRound !== ticket.round) return false;
    if (kept.serial && ticket.serial) return kept.serial === ticket.serial;
    return kept.games.length === ticket.games.length && kept.games.every((game, i) => game.join() === ticket.games[i].join());
  });
}

/**
 * 읽은 용지를 보여 주고 저장할지 묻는다. 당첨 여부는 여기서 보여 주지 않는다.
 * @param {Ticket} ticket
 */
function showScannedTicket(ticket) {
  state.scanned = ticket;
  ui.scanCamera.hidden = true;
  ui.scanConfirm.hidden = false;
  ui.confirmTitle.textContent = `${ticket.round}회 로또 · ${ticket.games.length}줄`;
  ui.confirmSub.textContent = `${formatDrawDay(ticket.round)} 추첨`;
  ui.confirmLines.replaceChildren(...ticket.games.map((numbers, index) => plainLine(numbers, index)));
  const same = findSameTicket(ticket);
  ui.confirmNote.textContent = same ? "이미 넣어 둔 용지예요." : "번호가 용지와 같은지 확인하고 저장해 주세요.";
  ui.confirmNote.classList.toggle("warn", Boolean(same));
  ui.confirmSave.disabled = Boolean(same);
  ui.confirmSave.textContent = same ? "이미 저장됨" : "구매한 로또에 저장";
  ui.confirmSave.focus();
  ui.announcer.textContent = `${ticket.round}회 로또 ${ticket.games.length}줄을 읽었어요.`;
}

/** 확인 화면의 용지를 구매한 로또 맨 위에 넣는다. */
function saveScannedTicket() {
  const ticket = state.scanned;
  if (!ticket || findSameTicket(ticket)) return;
  if (state.tickets.length >= MAX_TICKETS) {
    ui.confirmNote.textContent = `구매한 로또는 ${MAX_TICKETS}장까지 넣을 수 있어요. 지난 용지를 빼고 다시 해 주세요.`;
    ui.confirmNote.classList.add("warn");
    return;
  }
  /** @type {TicketBox} */
  const item = {
    targetRound: ticket.round,
    createdAt: Date.now(),
    games: ticket.games.map((numbers) => [...numbers]),
    serial: ticket.serial,
    checked: [],
  };
  const next = [item, ...state.tickets];
  if (!writeJson(STORE.tickets, next)) {
    ui.confirmNote.textContent = "저장하지 못했어요. 휴대폰 저장 공간을 확인해 주세요.";
    ui.confirmNote.classList.add("warn");
    return;
  }
  state.tickets = next;
  renderBoxes("ticket");
  closeScanner();
  ui.tickets.querySelector(`[data-box="${item.createdAt}"]`)?.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "center" });
  ui.announcer.textContent = `구매한 ${item.targetRound}회 로또 ${item.games.length}줄을 저장했어요.`;
}

/**
 * 사진 읽기가 실패했을 때 꺼 둔 카메라를 다시 켠다. 방금 띄운 안내 문구는 그대로 둔다.
 * (startCamera 는 안내 문구를 처음 것으로 되돌려서 여기선 쓰지 않는다)
 */
function resumeCamera() {
  if (!isScannerOpen() || ui.scanCamera.hidden) return;
  scanner.start(takeQrText).catch((error) => console.warn("카메라 다시 켜기 실패:", error));
}

/** 사진에서 QR 을 읽는다. 못 읽으면 카메라를 다시 켜서 바로 비춰 볼 수 있게 한다. */
async function readPhoto() {
  const file = ui.scanPhoto.files?.[0];
  ui.scanPhoto.value = "";
  if (!file) return;
  scanner.stop();
  setScanMessage("사진에서 QR 을 찾는 중이에요");
  try {
    const text = await readQrFromPhoto(file);
    if (!isScannerOpen()) return;
    if (text === null) {
      setScanMessage("사진에서 QR 을 찾지 못했어요. QR 이 크고 또렷하게 나오게 다시 찍어 주세요.", true);
      resumeCamera();
      return;
    }
    if (!takeQrText(text)) resumeCamera();
  } catch (error) {
    console.warn("사진 읽기 실패:", error);
    if (!isScannerOpen()) return;
    setScanMessage("사진을 읽지 못했어요. 다른 사진으로 해 주세요.", true);
    resumeCamera();
  }
}

function readWeightsForm() {
  /** @type {Record<string, number>} */
  const values = {};
  for (const kind of KINDS) {
    const text = weightInput(kind).value.trim();
    if (!/^\d{1,3}$/.test(text)) return null;
    values[kind] = Number(text);
  }
  return sanitizeWeights(values);
}

function bindEvents() {
  ui.drawBtn.addEventListener("click", drawGames);
  ui.saveBtn.addEventListener("click", saveRun);
  ui.refreshBtn.addEventListener("click", syncDraws);

  ui.qrBtn.addEventListener("click", openScanner);
  ui.scanClose.addEventListener("click", closeScanner);
  ui.confirmRetry.addEventListener("click", startCamera);
  ui.confirmSave.addEventListener("click", saveScannedTicket);
  ui.scanPhoto.addEventListener("change", readPhoto);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isScannerOpen()) closeScanner();
  });

  ui.weightsForm.addEventListener("submit", (event) => event.preventDefault());
  ui.weightsForm.addEventListener("input", () => {
    const weights = readWeightsForm();
    renderWeightsHint(weights);
    if (!weights) return;
    state.weights = weights;
    writeJson(STORE.weights, weights);
  });
  // 잘못 적은 채로 칸을 벗어나면 마지막으로 쓰던 값으로 되돌린다.
  ui.weightsForm.addEventListener("focusout", (event) => {
    if (ui.weightsForm.contains(/** @type {Node | null} */ (event.relatedTarget))) return;
    if (!readWeightsForm()) fillWeightsForm();
  });
  ui.weightsReset.addEventListener("click", () => {
    state.weights = { ...DEFAULT_WEIGHTS };
    writeJson(STORE.weights, state.weights);
    fillWeightsForm();
  });

  // 다른 탭(같은 주소로 연 다른 창)에서 저장하거나 빼면 이 탭의 목록도 그 값으로 맞춘다.
  // 안 맞추면 이 탭은 열 때 읽은 옛 목록을 들고 있다가, 다음에 저장할 때 그걸로 통째로 덮어써서
  // 다른 탭에서 저장한 번호나 구매한 로또가 사라진다.
  const boxKeys = [STORE.saved, STORE.tickets, STORE.results].map(storageName);
  window.addEventListener("storage", (event) => {
    // key 가 null 이면 저장소를 통째로 비운 것
    if (event.key !== null && !boxKeys.includes(event.key)) return;
    loadBoxes();
    renderBoxes("ticket");
    renderBoxes("saved");
    renderSaveButton();
  });

  document.addEventListener("visibilitychange", () => {
    // 다른 앱으로 넘어가면 카메라를 끄고, 돌아오면 다시 켠다.
    if (isScannerOpen() && !ui.scanCamera.hidden) {
      if (document.visibilityState === "hidden") scanner.stop();
      else startCamera();
    }
    // 켜 둔 채로 토요일 추첨이 지나갔을 수 있으니, 다시 볼 때 한 번 더 확인한다.
    if (document.visibilityState === "visible" && Date.now() - state.lastSyncAt > RESYNC_AFTER_MS) syncDraws();
  });
}

/** 저장한 번호, 구매한 로또, 확인해 둔 회차 결과를 저장소에서 다시 읽는다. */
function loadBoxes() {
  state.saved = parseSaved(readJson(STORE.saved));
  state.tickets = parseTickets(readJson(STORE.tickets));
  state.results = mergeDraws(readJson(STORE.results)).filter((draw) => draw.prizes);
}

async function init() {
  state.weights = sanitizeWeights(readJson(STORE.weights)) ?? { ...DEFAULT_WEIGHTS };
  state.run = parseRun(readJson(STORE.run));
  loadBoxes();
  pruneResults();

  bindEvents();
  fillWeightsForm();
  renderRun();
  renderRecent();
  renderBoxes("ticket");
  renderBoxes("saved");

  /** @type {Draw[]} */
  let bundled = [];
  try {
    bundled = await loadBundledDraws();
  } catch (error) {
    console.warn("회차 파일 읽기 실패:", error);
  }
  applyDraws(mergeDraws(bundled, readJson(STORE.draws)));
  await syncDraws();
}

init();
