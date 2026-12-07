/**
 * 카메라 · 사진에서 QR 글자 읽기.
 * QR 해독은 jsQR(vendor/jsQR.js, Apache-2.0)을 처음 스캔할 때 불러와 쓴다.
 * 사진과 화면은 기기 안에서만 읽고 어디에도 보내거나 저장하지 않는다.
 */

/** 카메라 화면을 몇 ms 마다 읽을지 */
const SCAN_EVERY_MS = 120;
/** QR 을 찾을 때 줄여서 읽는 그림의 긴 변 (크면 느리고 작으면 작은 QR 을 놓친다) */
const VIDEO_SIDE = 720;
/** 사진은 크기를 바꿔 가며 몇 번 더 읽어 본다 */
const PHOTO_TRIES = [
  { crop: 1, side: 1280 },
  { crop: 1, side: 800 },
  { crop: 0.6, side: 1000 },
];

/** @typedef {(data: Uint8ClampedArray, width: number, height: number, options?: object) => { data: string } | null} QrReader */

/** @type {Promise<QrReader> | null} */
let readerPromise = null;

/**
 * jsQR 를 한 번만 불러온다.
 * @returns {Promise<QrReader>}
 */
export function loadQrReader() {
  if (!readerPromise) {
    readerPromise = new Promise((resolve, reject) => {
      const loaded = () => /** @type {{ jsQR?: QrReader }} */ (/** @type {unknown} */ (window)).jsQR;
      if (typeof loaded() === "function") {
        resolve(/** @type {QrReader} */ (loaded()));
        return;
      }
      const script = document.createElement("script");
      script.src = new URL("../vendor/jsQR.js", import.meta.url).href;
      script.addEventListener("load", () => {
        const reader = loaded();
        if (typeof reader === "function") resolve(reader);
        else reject(new Error("QR 읽기 도구가 이상합니다"));
      });
      script.addEventListener("error", () => reject(new Error("QR 읽기 도구를 불러오지 못했습니다")));
      document.head.append(script);
    });
    // 실패하면 다음에 다시 불러올 수 있게 비운다.
    readerPromise.catch(() => {
      readerPromise = null;
    });
  }
  return readerPromise;
}

/** @type {CanvasRenderingContext2D | null} */
let context = null;

/**
 * 그림 가운데 정사각형을 잘라 줄인 뒤 QR 을 찾는다.
 * @param {QrReader} reader
 * @param {CanvasImageSource} source
 * @param {number} width
 * @param {number} height
 * @param {{ crop: number, side: number }} size
 * @param {"dontInvert" | "attemptBoth"} inversion
 * @returns {string | null} 읽은 글자
 */
function readSquare(reader, source, width, height, { crop, side }, inversion) {
  if (!context) {
    context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("그림을 읽을 수 없는 브라우저입니다");
  }
  const square = Math.min(width, height) * crop;
  if (square < 1) return null;
  const out = Math.max(1, Math.round(Math.min(square, side)));
  context.canvas.width = out;
  context.canvas.height = out;
  context.drawImage(source, (width - square) / 2, (height - square) / 2, square, square, 0, 0, out, out);
  const { data } = context.getImageData(0, 0, out, out);
  return reader(data, out, out, { inversionAttempts: inversion })?.data ?? null;
}

/**
 * 사진 한 장에서 QR 글자를 읽는다.
 * @param {Blob} file
 * @returns {Promise<string | null>} 못 찾으면 null
 */
export async function readQrFromPhoto(file) {
  const reader = await loadQrReader();
  const image = await createImageBitmap(file);
  try {
    for (const size of PHOTO_TRIES) {
      const text = readSquare(reader, image, image.width, image.height, size, "attemptBoth");
      if (text !== null) return text;
    }
    return null;
  } finally {
    image.close();
  }
}

/**
 * 카메라 스캐너. start 로 켜고 stop 으로 끈다.
 * @param {HTMLVideoElement} video 카메라 화면을 보여 줄 곳
 */
export function createScanner(video) {
  /** @type {MediaStream | null} */
  let stream = null;
  let timer = 0;
  // 켜고 끌 때마다 바뀐다. 기다리는 사이에 꺼졌으면 늦게 온 카메라를 바로 끈다.
  let session = 0;

  function stop() {
    session++;
    window.clearTimeout(timer);
    if (stream) for (const track of stream.getTracks()) track.stop();
    stream = null;
    video.srcObject = null;
  }

  /**
   * 카메라를 켜고 QR 이 보일 때마다 onText 를 부른다. onText 가 true 를 돌려주면 그만 읽는다.
   * 카메라를 쓸 수 없으면 오류(DOMException 의 name 으로 까닭을 안다)를 낸다.
   * @param {(text: string) => boolean} onText
   */
  async function start(onText) {
    stop();
    const mine = session;
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("카메라를 쓸 수 없습니다", "NotSupportedError");
    const reader = await loadQrReader();
    if (mine !== session) return;
    const media = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    if (mine !== session) {
      for (const track of media.getTracks()) track.stop();
      return;
    }
    stream = media;
    video.muted = true;
    video.setAttribute("playsinline", "");
    video.srcObject = media;
    await video.play();

    const tick = () => {
      if (mine !== session) return;
      if (video.readyState >= 2 && video.videoWidth > 0) {
        const text = readSquare(reader, video, video.videoWidth, video.videoHeight, { crop: 1, side: VIDEO_SIDE }, "dontInvert");
        if (text !== null && onText(text)) return;
      }
      timer = window.setTimeout(tick, SCAN_EVERY_MS);
    };
    tick();
  }

  return { start, stop };
}
