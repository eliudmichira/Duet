// ============================================================
//  Duet — Offscreen Voice Recorder & Player (Chrome MV3)
// ============================================================
// Records short push-to-talk Opus clips (24 kbps, 10s max) and plays
// incoming base64 clips from the partner without needing mic access on
// arbitrary video websites.
(() => {
  "use strict";

  const MAX_DURATION_MS = 10000;
  const TARGET_BITRATE = 24000;
  const MAX_BASE64_LEN = 80000;

  let stream = null;
  let recorder = null;
  let chunks = [];
  let recordStartAt = 0;
  let stopTimer = null;
  let pendingResolve = null;

  function pickMimeType() {
    if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return "";
    return ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm"]
      .find((m) => MediaRecorder.isTypeSupported(m)) || "";
  }

  function arrayBufferToBase64(buf) {
    const bytes = new Uint8Array(buf);
    let bin = "";
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      bin += String.fromCharCode(...bytes.subarray(i, i + step));
    }
    return btoa(bin);
  }

  function base64ToBlob(b64, mime) {
    const bin = atob(b64);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime || "audio/webm;codecs=opus" });
  }

  async function ensureStream() {
    if (stream && stream.active) return stream;
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
    return stream;
  }

  function clearStopTimer() {
    if (stopTimer) { clearTimeout(stopTimer); stopTimer = null; }
  }

  async function startRecording() {
    if (recorder && recorder.state === "recording") return { ok: true, already: true };
    let s;
    try {
      s = await ensureStream();
    } catch (err) {
      const name = err?.name || "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        return { error: "mic_denied" };
      }
      return { error: err?.message || name || "mic_error" };
    }

    chunks = [];
    const mimeType = pickMimeType();
    const opts = { audioBitsPerSecond: TARGET_BITRATE };
    if (mimeType) opts.mimeType = mimeType;

    try {
      recorder = new MediaRecorder(s, opts);
    } catch (err) {
      return { error: err?.message || "recorder_error" };
    }

    recorder.addEventListener("dataavailable", (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    });

    recorder.addEventListener("stop", async () => {
      clearStopTimer();
      const dur = Math.min(MAX_DURATION_MS / 1000, Math.max(0.1, Number(((Date.now() - recordStartAt) / 1000).toFixed(2))));
      const actualMime = recorder.mimeType || mimeType || "audio/webm;codecs=opus";
      const blob = new Blob(chunks, { type: actualMime });
      chunks = [];
      const resolve = pendingResolve;
      pendingResolve = null;

      // Release the mic track so the browser's red recording indicator clears right away.
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
        stream = null;
      }

      if (blob.size < 200) {
        if (resolve) resolve({ error: "too_short" });
        chrome.runtime.sendMessage({ type: "VOICE_RECORDED", error: "too_short" }).catch(() => {});
        return;
      }

      const buf = await blob.arrayBuffer();
      const audio = arrayBufferToBase64(buf);
      if (audio.length > MAX_BASE64_LEN) {
        if (resolve) resolve({ error: "too_large" });
        chrome.runtime.sendMessage({ type: "VOICE_RECORDED", error: "too_large" }).catch(() => {});
        return;
      }

      const payload = { ok: true, audio, mime: actualMime, dur };
      if (resolve) resolve(payload);
      // Also notify background in case stop happened via the 10s auto-cap.
      else chrome.runtime.sendMessage({ type: "VOICE_RECORDED", ...payload }).catch(() => {});
    });

    recordStartAt = Date.now();
    recorder.start(250);
    stopTimer = setTimeout(() => {
      if (recorder && recorder.state === "recording") {
        try { recorder.stop(); } catch {}
      }
    }, MAX_DURATION_MS);
    return { ok: true };
  }

  function stopRecording() {
    if (!recorder || recorder.state !== "recording") {
      return Promise.resolve({ error: "not_recording" });
    }
    return new Promise((resolve) => {
      pendingResolve = resolve;
      try { recorder.stop(); } catch (err) {
        pendingResolve = null;
        resolve({ error: err?.message || "stop_failed" });
      }
    });
  }

  function playClip(audioB64, mime) {
    return new Promise((resolve) => {
      let url = null;
      let settled = false;
      const done = (result) => {
        if (settled) return;
        settled = true;
        if (url) URL.revokeObjectURL(url);
        resolve(result);
      };
      try {
        const blob = base64ToBlob(audioB64, mime);
        url = URL.createObjectURL(blob);
        const a = new Audio(url);
        a.addEventListener("ended", () => done({ ok: true }));
        a.addEventListener("error", () => done({ error: "play_error" }));
        setTimeout(() => done({ ok: true, timeout: true }), 16000);
        a.play().catch((err) => done({ error: err?.message || "autoplay_blocked" }));
      } catch (err) {
        done({ error: err?.message || "decode_error" });
      }
    });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.target !== "offscreen") return;
    if (msg.type === "OFFSCREEN_START_REC") {
      startRecording().then(sendResponse);
      return true;
    }
    if (msg.type === "OFFSCREEN_STOP_REC") {
      stopRecording().then(sendResponse);
      return true;
    }
    if (msg.type === "OFFSCREEN_PLAY_CLIP") {
      playClip(msg.audio, msg.mime).then(sendResponse);
      return true;
    }
  });
})();
