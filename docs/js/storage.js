/**
 * 브라우저 저장소(localStorage)를 안전하게 쓰는 얇은 포장.
 * 사생활 보호 모드나 저장 공간 부족으로 실패해도 앱은 계속 돌아가야 하므로
 * 읽기는 실패하면 null, 쓰기는 실패하면 false 를 돌려주고 예외를 내지 않는다.
 * 읽은 값은 호출한 쪽에서 반드시 형식을 검사한다.
 */

// 이름을 바꾸기 전(LottoToy)부터 쓰던 이름표. 바꾸면 휴대폰에 저장해 둔 번호와 확률 설정을 못 읽는다.
const PREFIX = "lottotoy:";

/**
 * 실제 localStorage 에 들어가는 이름. 다른 탭이 바꾼 걸 알려 주는 storage 이벤트의 key 와 비교할 때 쓴다.
 * @param {string} key
 */
export const storageName = (key) => PREFIX + key;

/**
 * @param {string} key
 * @returns {unknown} 없거나 읽지 못하면 null
 */
export function readJson(key) {
  try {
    const text = globalThis.localStorage.getItem(storageName(key));
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * @param {string} key
 * @param {unknown} value
 * @returns {boolean} 저장했으면 true
 */
export function writeJson(key, value) {
  try {
    globalThis.localStorage.setItem(storageName(key), JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
