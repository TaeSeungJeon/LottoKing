// 사이트에 함께 올리는 회차 파일(docs/data/draws.json)을 최신 10회차로 갱신한다.
// 사용법: npm run update-draws
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  RECENT_DRAW_COUNT,
  fetchLatestDraws,
  fetchNewerDraws,
  latestBasis,
  mergeDraws,
  recentDraws,
} from "../docs/js/draws.js";

const FILE = join(dirname(fileURLToPath(import.meta.url)), "..", "docs", "data", "draws.json");

/** @returns {Promise<import("../docs/js/draws.js").Draw[]>} */
async function readCurrent() {
  try {
    return recentDraws(JSON.parse(await readFile(FILE, "utf8")));
  } catch {
    return [];
  }
}

const current = await readCurrent();
// 회차가 모자라거나 당첨금이 빠진 회차가 있으면 최신 회차 근처를 통째로 다시 받고, 다 있으면 그 뒤 회차만 받는다.
const complete = current.length >= RECENT_DRAW_COUNT && current.every((draw) => draw.prizes);
const fetched = complete ? await fetchNewerDraws(current[current.length - 1].round) : await fetchLatestDraws();
const recent = recentDraws(mergeDraws(current, fetched));

if (latestBasis(recent) === null) {
  throw new Error("규칙에 쓸 최근 회차를 만들지 못했습니다. 동행복권 응답을 확인하세요.");
}
if (!recent.every((draw) => draw.prizes)) {
  throw new Error("당첨금이 빠진 회차가 있습니다. 동행복권 응답을 확인하세요.");
}
if (recent.length < RECENT_DRAW_COUNT) {
  throw new Error(`최근 ${RECENT_DRAW_COUNT}회차를 다 받지 못했습니다 (${recent.length}회차). 잠시 뒤 다시 실행하세요.`);
}

await mkdir(dirname(FILE), { recursive: true });
await writeFile(FILE, `[\n${recent.map((draw) => `  ${JSON.stringify(draw)}`).join(",\n")}\n]\n`);

const first = recent[0];
const last = recent[recent.length - 1];
console.log(`${first.round}~${last.round}회 저장 (마지막 추첨일 ${last.date})`);
