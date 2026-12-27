(() => {
  "use strict";

  const MAX_DURATION_MS = 10000;
  const TARGET_BITRATE = 24000;
  const MAX_BASE64_LEN = 80000;

  const $ = (id) => document.getElementById(id);
  const permPill = $("perm-pill");
  const permText = $("perm-text");
  const allowBtn = $("allow-btn");
  const pttBtn = $("ptt-btn");
  const pttLabel = $("ptt-label");
  const meterFill = $("meter-fill");
  const timerText = $("timer-text");
  const msgEl = $("msg");
  const playback = $("playback");
  const audioEl = $("audio");

  let stream = null;
  let recorder = null;
  let chunks = [];
  let recordStartAt = 0;
  let stopTimer = null;
  let tickTimer = null;
  let audioCtx = null;
  let analyser = null;
  let meterRaf = null;
  let lastBlobUrl = null;
  let activePointerId = null;

  function setMsg(text, isError = false) {
    msgEl.textContent = text || "";
    msgEl.className = isError ? "msg err" : "msg";
  }

  function setPermUI(state, label) {
    permPill.dataset.state = state;
    permText.textContent = label;
    const ready = state === "granted";
    pttBtn.disabled = !ready;
    allowBtn.textContent = ready ? "Mic ready" : "Allow mic";
    allowBtn.classList.toggle("is-primary", !ready);
    allowBtn.disabled = ready && !!stream;
  }

  function pickMimeType() {
    if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
      return "";
    }
    const candidates = [
      "audio/webm;codecs=opus",
      "audio/ogg;codecs=opus",
      "audio/webm",
    ];
    return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";
  }

  function setupMeter(mediaStream) {
    try {
      if (!audioCtx) audioCtx = new AudioContext();
      if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      const src = audioCtx.createMediaStreamSource(mediaStream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
    } catch {
      analyser = null;
    }
  }

  function runMeter() {
    if (!analyser || !recorder || recorder.state !== "recording") {
      meterFill.style.transform = "scaleX(0)";
      return;
    }
    const data = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteTimeDomainData(data);
    let peak = 0;
    for (let i = 0; i < data.length; i++) {
      const v = Math.abs(data[i] - 128) / 128;
      if (v > peak) peak = v;
    }
    meterFill.style.transform = `scaleX(${Math.min(1, peak * 1.8).toFixed(3)})`;
    meterRaf = requestAnimationFrame(runMeter);
  }

  function stopMeter() {
    if (meterRaf) { cancelAnimationFrame(meterRaf); meterRaf = null; }
    meterFill.style.transform = "scaleX(0)";
  }

  async function ensureStream() {
    if (stream && stream.active) return stream;
    if (!navigator.mediaDevices?.getUserMedia) {
      setPermUI("denied", "Microphone unavailable");
      setMsg("This browser does not support microphone capture here.", true);
      return null;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      setupMeter(stream);
      setPermUI("granted", "Microphone allowed");
      setMsg("Ready — hold the button (or Space) to record a test clip.");
      return stream;
    } catch (err) {
      const name = err?.name || "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setPermUI("denied", "Microphone blocked");
        setMsg("Permission denied. Allow microphone access in Chrome site settings for Duet.", true);
      } else if (name === "NotFoundError") {
        setPermUI("denied", "No microphone found");
        setMsg("No microphone device was detected.", true);
      } else {
        setPermUI("prompt", "Microphone error");
        setMsg(`Couldn't access microphone: ${err?.message || name}`, true);
      }
      return null;
    }
  }

  async function checkPermission() {
    if (!navigator.permissions?.query) {
      setPermUI("prompt", "Permission needed");
      return;
    }
    try {
      const status = await navigator.permissions.query({ name: "microphone" });
      const apply = () => {
        if (status.state === "granted") {
          setPermUI("granted", "Microphone allowed");
          setMsg("Permission already granted. Hold to test a voice clip.");
        } else if (status.state === "denied") {
          setPermUI("denied", "Microphone blocked");
          setMsg("Microphone is blocked for Duet in browser settings.", true);
        } else {
          setPermUI("prompt", "Permission needed");
        }
      };
      apply();
      status.addEventListener("change", apply);
    } catch {
      setPermUI("prompt", "Permission needed");
    }
  }

  function clearRecordTimers() {
    if (stopTimer) { clearTimeout(stopTimer); stopTimer = null; }
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  }

  async function startRecording() {
    if (recorder && recorder.state === "recording") return;
    const s = await ensureStream();
    if (!s) return;

    chunks = [];
    const mimeType = pickMimeType();
    const opts = { audioBitsPerSecond: TARGET_BITRATE };
    if (mimeType) opts.mimeType = mimeType;

    try {
      recorder = new MediaRecorder(s, opts);
    } catch (err) {
      setMsg(`MediaRecorder failed: ${err?.message || err}`, true);
      return;
    }

    recorder.addEventListener("dataavailable", (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    });

    recorder.addEventListener("stop", async () => {
      clearRecordTimers();
      stopMeter();
      pttBtn.classList.remove("recording");
      if (pttLabel) pttLabel.textContent = "Hold to test (or hold Space)";

      const elapsedSec = Math.min(MAX_DURATION_MS / 1000, Math.max(0.1, (Date.now() - recordStartAt) / 1000));
      const actualMime = recorder.mimeType || mimeType || "audio/webm";
      const blob = new Blob(chunks, { type: actualMime });
      chunks = [];

      if (blob.size === 0) {
        setMsg("No audio captured — try holding a bit longer.", true);
        return;
      }

      if (lastBlobUrl) URL.revokeObjectURL(lastBlobUrl);
      lastBlobUrl = URL.createObjectURL(blob);
      audioEl.src = lastBlobUrl;
      playback.hidden = false;

      const b64Len = Math.ceil(blob.size / 3) * 4;
      $("meta-mime").textContent = actualMime;
      $("meta-dur").textContent = `${elapsedSec.toFixed(1)}s`;
      $("meta-bytes").textContent = `${blob.size.toLocaleString()} bytes`;
      const b64El = $("meta-b64");
      b64El.textContent = `${b64Len.toLocaleString()} / ${MAX_BASE64_LEN.toLocaleString()}`;
      b64El.className = b64Len <= MAX_BASE64_LEN ? "ok" : "over";

      setMsg(
        b64Len <= MAX_BASE64_LEN
          ? "Recorded locally. Fits within the 80,000-char RTDB limit."
          : "Recorded locally, but exceeds the 80,000-char RTDB limit.",
        b64Len > MAX_BASE64_LEN
      );
    });

    recordStartAt = Date.now();
    timerText.textContent = "0.0s";
    pttBtn.classList.add("recording");
    if (pttLabel) pttLabel.textContent = "Recording… release to stop";
    setMsg("Recording…");
    recorder.start(250);
    runMeter();

    tickTimer = setInterval(() => {
      const sec = Math.min(MAX_DURATION_MS / 1000, (Date.now() - recordStartAt) / 1000);
      timerText.textContent = `${sec.toFixed(1)}s`;
    }, 100);
    stopTimer = setTimeout(() => stopRecording(), MAX_DURATION_MS);
  }

  function stopRecording() {
    if (recorder && recorder.state === "recording") {
      try { recorder.stop(); } catch {}
    }
  }

  allowBtn.addEventListener("click", () => { ensureStream(); });

  pttBtn.addEventListener("pointerdown", (e) => {
    if (pttBtn.disabled) return;
    activePointerId = e.pointerId;
    try { pttBtn.setPointerCapture(e.pointerId); } catch {}
    startRecording();
  });
  const endPointer = (e) => {
    if (activePointerId !== null && e.pointerId !== activePointerId) return;
    activePointerId = null;
    stopRecording();
  };
  pttBtn.addEventListener("pointerup", endPointer);
  pttBtn.addEventListener("pointercancel", endPointer);

  document.addEventListener("keydown", (e) => {
    if (e.code === "Space" && !e.repeat && !pttBtn.disabled && e.target.tagName !== "AUDIO") {
      e.preventDefault();
      startRecording();
    }
  });
  document.addEventListener("keyup", (e) => {
    if (e.code === "Space") stopRecording();
  });

  window.addEventListener("beforeunload", () => {
    clearRecordTimers();
    stopMeter();
    if (lastBlobUrl) URL.revokeObjectURL(lastBlobUrl);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (audioCtx) audioCtx.close().catch(() => {});
  });

  // Expose tiny debug hook for automated tests only when already open locally.
  window.__duetVoiceTest = { startRecording, stopRecording, ensureStream };

  checkPermission();
})();
