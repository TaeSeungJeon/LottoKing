/**
 * LottoToy 화면.
 * 규칙 계산은 rules.js, 회차 데이터는 draws.js 가 맡고 여기서는 화면과 저장만 다룬다.
 * 밖에서 온 값은 글자(textContent)로만 화면에 넣는다.
 */

import { fetchLatestDraws, fetchNewerDraws, latestBasis, loadBundledDraws, mergeDraws, recentDraws } from "./draws.js";
import { createRandomInt } from "./random.js";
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
import { readJson, writeJson } from "./storage.js";

/**
 * @typedef {import("./draws.js").Draw} Draw
 * @typedef {import("./rules.js").Kind} Kind
 * @typedef {import("./rules.js").Weights} Weights
 * @typedef {{ targetRound: number, createdAt: number, games: number[][] }} Run
 *   한 번 뽑은 결과. targetRound: 몇 회 추첨용인지, games: 5줄 × 번호 6개(오름차순)
 */

const STORE = { draws: "draws:v1", weights: "weights:v1", run: "run:v2", saved: "saved:v1" };
/** 저장해 둘 수 있는 묶음(5줄) 수 */
const MAX_SAVED = 30;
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
  /** @type {Run[]} 저장해 둔 묶음들 (최근에 저장한 것이 앞) */
  saved: [],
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

  /** @type {number[][]} */
  const cleanGames = [];
  for (const game of games) {
    if (!Array.isArray(game) || game.length !== NUMBERS_PER_GAME) return null;
    if (!game.every(isLottoNumber)) return null;
    if (game.some((n, i) => i > 0 && game[i - 1] >= n)) return null; // 오름차순 + 중복 없음
    cleanGames.push([...game]);
  }
  return { targetRound, createdAt, games: cleanGames };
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

/** 저장한 묶음들을 맨 아래에 그린다. 묶음마다 − 버튼으로 뺄 수 있다. */
function renderSaved() {
  const boxes = state.saved.map((item) => {
    const box = el("article", "saved-box");
    const head = el("header", "saved-head");
    const title = el("h3", "", `저장된 ${item.targetRound}회차 추첨 번호`);
    title.append(el("small", "", formatStamp(item.createdAt)));
    const remove = el("button", "minus-btn", "−");
    remove.setAttribute("type", "button");
    remove.setAttribute("aria-label", `저장된 ${item.targetRound}회차 번호 빼기`);
    remove.addEventListener("click", () => removeSaved(item.createdAt));
    head.append(title, remove);

    const list = el("ol", "saved-games");
    item.games.forEach((numbers, index) => {
      const row = el("li");
      row.setAttribute("aria-label", `${GAME_LABELS[index]}줄: ${numbers.join(", ")}`);
      const label = el("span", "game-label", GAME_LABELS[index]);
      label.setAttribute("aria-hidden", "true");
      row.append(label);
      for (const number of numbers) {
        const ball = el("span", `mini ${bandClass(number)}`, String(number));
        ball.setAttribute("aria-hidden", "true");
        row.append(ball);
      }
      list.append(row);
    });
    box.append(head, list);
    return box;
  });
  ui.saved.replaceChildren(...boxes);
}

/**
 * 저장돼 있던 묶음 목록을 검사한다. 이상한 묶음과 겹치는 묶음은 버린다.
 * @param {unknown} value
 * @returns {Run[]}
 */
function parseSaved(value) {
  if (!Array.isArray(value)) return [];
  /** @type {Run[]} */
  const list = [];
  for (const item of value) {
    const run = parseRun(item);
    if (run && !list.some((kept) => kept.createdAt === run.createdAt)) list.push(run);
  }
  return list.slice(0, MAX_SAVED);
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
  const next = [{ ...run, games: run.games.map((numbers) => [...numbers]) }, ...state.saved];
  if (!writeJson(STORE.saved, next)) {
    flashSaveButton("저장 실패");
    return;
  }
  state.saved = next;
  renderSaved();
  renderSaveButton();
}

/** @param {number} createdAt 뺄 묶음을 뽑은 시각 */
function removeSaved(createdAt) {
  state.saved = state.saved.filter((item) => item.createdAt !== createdAt);
  writeJson(STORE.saved, state.saved);
  renderSaved();
  renderSaveButton();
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

  // 켜 둔 채로 토요일 추첨이 지나갔을 수 있으니, 다시 볼 때 한 번 더 확인한다.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - state.lastSyncAt > RESYNC_AFTER_MS) syncDraws();
  });
}

async function init() {
  state.weights = sanitizeWeights(readJson(STORE.weights)) ?? { ...DEFAULT_WEIGHTS };
  state.run = parseRun(readJson(STORE.run));
  state.saved = parseSaved(readJson(STORE.saved));

  bindEvents();
  fillWeightsForm();
  renderRun();
  renderRecent();
  renderSaved();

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
