# Duet — Privacy Policy

_Last updated: 2026-12-25_

Duet is a browser extension that synchronizes play, pause, and seek events
for two people watching the same video. This document describes exactly
what data the extension touches, where it goes, and how long it lives.

## Short version

- Duet sends a small amount of session data through a developer-managed
  Firebase Realtime Database when you are inside a room.
- That data is the minimum needed for sync: the URL and title of the page
  you're on, the current playback timestamp, your chosen display name, and
  any reactions or short messages you send to your partner.
- Unsaved rooms are deleted when the last partner leaves, or automatically
  after 7 days of inactivity. Saved rooms keep only playback position,
  watch-time counter, and a `paired` flag (never names or messages) and are
  deleted after 90 days of inactivity. The database isn't logged, exported,
  analyzed, or shared with any third party.
- There are no analytics SDKs, no advertising SDKs, and no telemetry.

## What gets transmitted, and when

The extension transmits **nothing** until you click **Create a room** or
**Join room** in the popup. After that, while you remain in a room:

| Data | Purpose |
|---|---|
| The 6-character room code | Identifies the room you and your partner share |
| URL of the page with the active video | So both sides can detect they're on the same page and so the popup can show what your partner is watching |
| Hostname and page title | Shown in the partner card |
| Active video's `currentTime`, `duration`, `paused`, `playbackRate` | Drives the actual sync |
| Display name and avatar emoji you choose | Labels your actions to your partner ("Alice paused") |
| Reactions and short chat messages you send | Delivered to your partner; auto-deleted from the database 6 seconds after they're sent |
| Push-to-talk voice clips you record (Chrome) | Delivered to your partner only while you hold the mic button (max 10s Opus audio, <= 80 KB base64); auto-deleted right after playback or within ~15 seconds |
| A randomly generated user ID for the current session | Lets us tell your events apart from your partner's |

The extension does **not** read or transmit form contents, passwords,
autofill data, bookmarks, history from other tabs, or anything from the
page outside of the active `<video>` element and the page's URL/title.

## Where data is stored

All transmitted data is written to a Firebase Realtime Database hosted in
Google Cloud (Europe-West / Belgium region) and managed by Duet's developer. Access
to the project is restricted to the developer; the database is not
publicly browsable.

Within the database, all data lives under the room code. Lifetime:

- **Presence records** (the "who is currently in the room" flag) are
  deleted automatically when you close the tab or disconnect, typically
  within 60 seconds.
- **Reactions and chat messages** are deleted automatically about 6
  seconds after they're sent.
- **Push-to-talk voice clips** (recorded only while holding the mic
  button, max 10s) are deleted automatically right after your partner's
  browser plays them, or within ~15 seconds if not delivered.
- **Room state** (last-known playback position, partner metadata) is
  retained while at least one partner is active. For unsaved rooms, the
  entire room record is removed when the last partner leaves. A room two
  people have met in is saved so you can come back to the same code; it
  keeps only its playback position, shared watch-time counter, and a
  `paired` flag (never names or messages, which are removed when you
  leave). A scheduled daily cleanup job deletes unsaved rooms idle for
  7 days and saved rooms idle for 90 days.
- **Ready checks** ("Both ready?") are a short-lived record of who
  pressed ready; removed a few seconds after the countdown or when
  cancelled.

The developer does not analyze, export, or sell the contents of the
database. The data is read by Firebase's realtime infrastructure solely
to deliver each side's events to the other side.

## What the extension stores locally on your computer

Inside your browser's `chrome.storage.local`:

- The display name and avatar emoji you chose
- The room code and user ID of your current session (so the extension
  can rejoin after a reload)
- The position of the floating badge on screen and whether you've
  minimized it
- A small diagnostic record of the last few writes (for debugging)
- "Our story" totals: for each saved room (or partner display name), how
  long the two of you played the same video at the same time, which days
  you did, and the last title — shown in the popup as e.g. "12h 30m
  watched together · 6 nights"
- Your saved rooms (up to 6): the room code, your partner's display name
  and avatar, and when you last used it — so the popup can offer
  "Watch with …"

Inside `chrome.storage.session` (cleared when the browser closes): the
text messages of your current room, so the chat history survives the
extension restarting itself.

These never leave your computer. They are removed when you uninstall
the extension.

## Permissions, in plain English

- **`storage`** — Save your display name and current room locally so you
  don't have to retype them.
- **`offscreen`** (Chrome) — Record and play short push-to-talk voice clips
  in an isolated extension page without asking for microphone access on
  individual video websites.
- **`tabs`** — Identify which tab the video is in so play/pause events go
  to the right place.
- **`scripting`** + **`webNavigation`** — Inject the sync logic into every
  frame of a video page (some sites put the player in a cross-origin
  iframe) and route messages to the correct frame.
- **`<all_urls>`** — Duet works on any site with an HTML5 `<video>`
  element. This permission is required to detect a video regardless of
  the site you're on. The extension reads only the video's playback
  state, the page URL, and the page title.

## Third parties

- **Google Firebase / Google Cloud Platform.** All sync traffic flows
  through a Firebase Realtime Database hosted on Google's infrastructure.
  Your usage of Duet is therefore also subject to Google's privacy
  practices for Firebase. See <https://firebase.google.com/support/privacy>.
- **No analytics, advertising, error reporting, or telemetry SDKs** are
  bundled with Duet.
- **No image services.** Emoji and avatar artwork ships inside the
  extension, so pages you watch on make no requests to emoji or avatar
  servers on Duet's behalf.

## Limited Use

Duet's use of information received from the browser and from Google APIs will
adhere to the Chrome Web Store User Data Policy, including the Limited Use
requirements.

- Data is used solely to provide and maintain Duet's single purpose:
  synchronizing video playback and brief reactions/messages between two
  partners in a room.
- Data is never sold, used for personalized advertising, transferred to data
  brokers, or used for credit-worthiness or lending purposes.
- Data is not transferred to third parties except to Google Firebase to
  deliver room events in real time, or when required to comply with
  applicable law or protect against abuse.
- Humans do not read user data except with explicit user consent, for
  security purposes, or to comply with applicable law.

## Children

Duet is not directed at children under 13 and does not knowingly collect
data from them.

## Changes

If this policy changes in a material way, the new version will ship in a
release of the extension and be visible in the GitHub repository. The
"Last updated" date at the top will move.

## Contact

For questions about this policy, open an issue on the Duet GitHub
repository: <https://github.com/eliudmichira/Duet>.
