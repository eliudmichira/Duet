// ============================================================
//  Duet — Voice RTDB rules tests (Database Emulator)
// ============================================================
// Tests anonymous-auth `voiceMembers` slot claiming and `voice` clip access,
// including a 3rd authenticated user being completely refused.
//
//   cd firebase
//   firebase emulators:exec --only database --project demo-duet "node voice-rules.test.mjs"

const HOST = process.env.FIREBASE_DATABASE_EMULATOR_HOST || "127.0.0.1:9000";
const BASE = `http://${HOST}`, NS = "demo-duet-default-rtdb";
const TS = { ".sv": "timestamp" };

// Unsigned JWTs are accepted by the RTDB emulator when passed as `auth=<jwt>`.
function fakeAuth(uid) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  return `${b64({ alg: "none", typ: "JWT" })}.${b64({ user_id: uid, sub: uid, aud: "demo-duet", iss: "https://securetoken.google.com/demo-duet", iat: 1, exp: 4102444800 })}.`;
}

const tokA = fakeAuth("uid_alice");
const tokB = fakeAuth("uid_bob");
const tokC = fakeAuth("uid_mallory");

let pass = 0, fail = 0;
async function req(method, path, body, auth) {
  const qs = new URLSearchParams({ ns: NS });
  if (auth) qs.set("auth", auth);
  const r = await fetch(`${BASE}/${path}.json?${qs}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return r.status;
}
async function expect(label, want, method, path, body, auth) {
  const s = await req(method, path, body, auth);
  const ok = want === "ok" ? s === 200 : s === 401;
  ok ? pass++ : fail++;
  console.log(`${ok ? "PASS" : "FAIL"} [${want}] ${label} (${s})`);
}

const goodClip = (uid, extra = {}) => ({
  from: uid,
  at: TS,
  audio: "A".repeat(4000),
  mime: "audio/webm;codecs=opus",
  dur: 3.2,
  ...extra,
});

console.log("--- unauthenticated access denied");
await expect("anon read slot a", "deny", "GET", "voiceMembers/ROOM01/a");
await expect("anon write slot a", "deny", "PUT", "voiceMembers/ROOM01/a", "uid_alice");
await expect("anon read voice", "deny", "GET", "voice/ROOM01");
await expect("anon write voice clip", "deny", "PUT", "voice/ROOM01/c1", goodClip("uid_alice"));

console.log("--- slot claiming (A and B)");
await expect("A claims slot a", "ok", "PUT", "voiceMembers/ROOM01/a", "uid_alice", tokA);
await expect("B reads slot a", "ok", "GET", "voiceMembers/ROOM01/a", undefined, tokB);
await expect("B claims slot b", "ok", "PUT", "voiceMembers/ROOM01/b", "uid_bob", tokB);
await expect("A cannot claim slot b (taken by B)", "deny", "PUT", "voiceMembers/ROOM01/b", "uid_alice", tokA);
await expect("B cannot delete slot a (owned by A)", "deny", "DELETE", "voiceMembers/ROOM01/a", undefined, tokB);
await expect("A cannot spoof B's uid in slot a", "deny", "PUT", "voiceMembers/ROOM01/a", "uid_bob", tokA);
await expect("A cannot list all voiceMembers", "deny", "GET", "voiceMembers", undefined, tokA);
await expect("A cannot claim invalid slot c", "deny", "PUT", "voiceMembers/ROOM01/c", "uid_alice", tokA);
await expect("A cannot claim short room code", "deny", "PUT", "voiceMembers/AB/a", "uid_alice", tokA);

console.log("--- third user (C / Mallory) refused");
await expect("C cannot overwrite slot a", "deny", "PUT", "voiceMembers/ROOM01/a", "uid_mallory", tokC);
await expect("C cannot overwrite slot b", "deny", "PUT", "voiceMembers/ROOM01/b", "uid_mallory", tokC);
await expect("C cannot delete slot a", "deny", "DELETE", "voiceMembers/ROOM01/a", undefined, tokC);
await expect("C cannot claim slot c", "deny", "PUT", "voiceMembers/ROOM01/c", "uid_mallory", tokC);
await expect("C cannot read voice/ROOM01", "deny", "GET", "voice/ROOM01", undefined, tokC);
await expect("C cannot write clip to voice/ROOM01", "deny", "PUT", "voice/ROOM01/c_evil", goodClip("uid_mallory"), tokC);
await expect("C cannot spoof A's uid in clip", "deny", "PUT", "voice/ROOM01/c_spoof", goodClip("uid_alice"), tokC);

console.log("--- voice clip send, read, validate, delete");
await expect("A sends valid clip", "ok", "PUT", "voice/ROOM01/c1", goodClip("uid_alice"), tokA);
await expect("B reads voice/ROOM01", "ok", "GET", "voice/ROOM01", undefined, tokB);
await expect("B reads clip c1", "ok", "GET", "voice/ROOM01/c1", undefined, tokB);
await expect("A cannot overwrite clip c1", "deny", "PUT", "voice/ROOM01/c1", goodClip("uid_alice"), tokA);
await expect("B cannot overwrite clip c1", "deny", "PUT", "voice/ROOM01/c1", goodClip("uid_bob"), tokB);
await expect("C cannot delete clip c1", "deny", "DELETE", "voice/ROOM01/c1", undefined, tokC);
await expect("A spoofing B's from denied", "deny", "PUT", "voice/ROOM01/c_bad1", goodClip("uid_bob"), tokA);
await expect("forged timestamp denied", "deny", "PUT", "voice/ROOM01/c_bad2", goodClip("uid_alice", { at: 1234 }), tokA);
await expect("oversized audio (>80000) denied", "deny", "PUT", "voice/ROOM01/c_bad3", goodClip("uid_alice", { audio: "A".repeat(80001) }), tokA);
await expect("empty audio denied", "deny", "PUT", "voice/ROOM01/c_bad4", goodClip("uid_alice", { audio: "" }), tokA);
await expect("extra junk field denied", "deny", "PUT", "voice/ROOM01/c_bad5", goodClip("uid_alice", { junk: 1 }), tokA);
await expect("dur > 15 denied", "deny", "PUT", "voice/ROOM01/c_bad6", goodClip("uid_alice", { dur: 20 }), tokA);
await expect("B deletes clip c1 after playback", "ok", "DELETE", "voice/ROOM01/c1", undefined, tokB);

console.log("--- slot release & reclaim");
await expect("A releases slot a", "ok", "DELETE", "voiceMembers/ROOM01/a", undefined, tokA);
await expect("A can no longer read voice/ROOM01", "deny", "GET", "voice/ROOM01", undefined, tokA);
await expect("C claims vacated slot a", "ok", "PUT", "voiceMembers/ROOM01/a", "uid_mallory", tokC);
await expect("C can now read voice/ROOM01", "ok", "GET", "voice/ROOM01", undefined, tokC);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
