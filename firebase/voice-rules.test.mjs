// ============================================================
//  Duet — Voice RTDB rules tests (Option A: no Auth, presence-gated)
// ============================================================
// Tests `rooms/$roomId/voice/$clipId` using the Database Emulator REST API.
//
//   cd firebase
//   firebase emulators:exec --only database --project demo-duet "node voice-rules.test.mjs"

const HOST = process.env.FIREBASE_DATABASE_EMULATOR_HOST || "127.0.0.1:9000";
const BASE = `http://${HOST}`, NS = "demo-duet-default-rtdb";
const TS = { ".sv": "timestamp" };

let pass = 0, fail = 0;
async function req(method, path, body) {
  const r = await fetch(`${BASE}/${path}.json?ns=${NS}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return r.status;
}
async function expect(label, want, method, path, body) {
  const s = await req(method, path, body);
  const ok = want === "ok" ? s === 200 : s === 401;
  ok ? pass++ : fail++;
  console.log(`${ok ? "PASS" : "FAIL"} [${want}] ${label} (${s})`);
}

const room = (u) => ({ state: { action: "pause", currentTime: 0, updatedBy: u, serverTime: TS }, host: u, created: TS, lastTouch: TS });
const goodClip = (uid, extra = {}) => ({
  from: uid,
  at: TS,
  audio: "A".repeat(4000),
  mime: "audio/webm;codecs=opus",
  dur: 3.2,
  ...extra,
});

console.log("--- setup room & presence");
await expect("create room", "ok", "PUT", "rooms/VROOM1", room("u1"));
await expect("u1 presence", "ok", "PUT", "presence/VROOM1/u1", { joined: TS });
await expect("u2 presence", "ok", "PUT", "presence/VROOM1/u2", { joined: TS });

console.log("--- voice clip send, read, validate, delete");
await expect("u1 sends valid clip", "ok", "PUT", "rooms/VROOM1/voice/c1", goodClip("u1"));
await expect("u2 reads clip c1", "ok", "GET", "rooms/VROOM1/voice/c1");
await expect("overwrite existing clip denied", "deny", "PUT", "rooms/VROOM1/voice/c1", goodClip("u1"));
await expect("non-member from denied", "deny", "PUT", "rooms/VROOM1/voice/c_ghost", goodClip("ghost"));
await expect("forged timestamp denied", "deny", "PUT", "rooms/VROOM1/voice/c_ts", goodClip("u1", { at: 1234 }));
await expect("oversized audio (>80000) denied", "deny", "PUT", "rooms/VROOM1/voice/c_big", goodClip("u1", { audio: "A".repeat(80001) }));
await expect("empty audio denied", "deny", "PUT", "rooms/VROOM1/voice/c_empty", goodClip("u1", { audio: "" }));
await expect("dur > 15 denied", "deny", "PUT", "rooms/VROOM1/voice/c_dur", goodClip("u1", { dur: 20 }));
await expect("extra junk field denied", "deny", "PUT", "rooms/VROOM1/voice/c_junk", goodClip("u1", { junk: 1 }));
await expect("missing room denied", "deny", "PUT", "rooms/ZZZZZZ/voice/c1", goodClip("u1"));
await expect("u2 deletes clip c1 after playback", "ok", "DELETE", "rooms/VROOM1/voice/c1");
await expect("late delete on missing room ok", "ok", "DELETE", "rooms/ZZZZZZ/voice/c1");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
