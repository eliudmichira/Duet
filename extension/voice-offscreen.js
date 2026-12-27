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

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  let playCtx = null;
  function getPlayContext() {
    if (!playCtx || playCtx.state === "closed") {
      const AC = self.AudioContext || self.webkitAudioContext;
      if (AC) playCtx = new AC();
    }
    return playCtx;
  }

  async function playViaWebAudio(bytes) {
    const ctx = getPlayContext();
    if (!ctx) throw new Error("no_audiocontext");
    if (ctx.state === "suspended") await ctx.resume();
    // decodeAudioData detaches the buffer, so pass a copy.
    const buf = await ctx.decodeAudioData(bytes.buffer.slice(0));
    return new Promise((resolve, reject) => {
      try {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const gain = ctx.createGain();
        gain.gain.value = 1.0;
        src.connect(gain);
        gain.connect(ctx.destination);
        const timer = setTimeout(() => resolve({ ok: true, timeout: true }), Math.ceil(buf.duration * 1000) + 1500);
        src.addEventListener("ended", () => {
          clearTimeout(timer);
          resolve({ ok: true, via: "webaudio", dur: buf.duration });
        });
        src.start(0);
      } catch (err) {
        reject(err);
      }
    });
  }

  function playViaAudioElement(bytes, mime) {
    return new Promise((resolve) => {
      let url = null;
      let el = null;
      let settled = false;
      const done = (result) => {
        if (settled) return;
        settled = true;
        if (el) { try { el.pause(); el.remove(); } catch {} }
        if (url) URL.revokeObjectURL(url);
        resolve(result);
      };
      try {
        const blob = new Blob([bytes], { type: mime || "audio/webm;codecs=opus" });
        url = URL.createObjectURL(blob);
        el = document.createElement("audio");
        el.src = url;
        el.volume = 1.0;
        el.muted = false;
        el.playsInline = true;
        document.body.appendChild(el);
        el.addEventListener("ended", () => done({ ok: true, via: "audio" }));
        el.addEventListener("error", () => done({ error: el.error?.message || "play_error" }));
        setTimeout(() => done({ ok: true, timeout: true, via: "audio" }), 18000);
        el.play().catch((err) => done({ error: err?.message || "autoplay_blocked" }));
      } catch (err) {
        done({ error: err?.message || "decode_error" });
      }
    });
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

  async function playClip(audioB64, mime) {
    let bytes;
    try {
      bytes = base64ToBytes(audioB64);
    } catch (err) {
      return { error: err?.message || "decode_error" };
    }
    // Try Web Audio first (most reliable in MV3 offscreen documents), then
    // fall back to a DOM-attached <audio> element.
    try {
      return await playViaWebAudio(bytes);
    } catch (waErr) {
      const elRes = await playViaAudioElement(bytes, mime);
      if (elRes?.error) {
        return { error: `${elRes.error} (webaudio: ${waErr?.message || waErr})` };
      }
      return elRes;
    }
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
