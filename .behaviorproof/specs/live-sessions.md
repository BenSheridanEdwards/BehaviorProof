# Live Sessions

Live Sessions is the product this repository's end-to-end suite drives: the
fixture app in `fixture/server.mjs`. This file states what the product is
meant to do. The catalogue states what the suite proves. BehaviorProof
compares the two on every pull request.

A behaviour here carries the key its catalogue entry carries, so one key
states and proves one thing. An entry with no verified proof is reported as
stated but not proven. A proven behaviour no entry names is reported as
proven but not stated. Neither can fail a check.

## Behaviours

- `session-list`: Given the user is signed in, when the user opens the sessions page, then the list of sessions is visible and the live session is listed.
- `join-live-session`: Given a session is live, when the user joins it, then the live session view opens.
- `expired-session-refusal`: Given the selected session is expired, when the user attempts to join, then entry is refused and the reason is visible.
- `guest-join-hidden`: Given the visitor is a guest, when the visitor opens a session, then the join button is hidden and a sign-in prompt is visible and a guest notice is shown.
- `malformed-link`: Given a session link is malformed, when the user opens it, then an error page is shown.
- `listener-reconnect`: Given a listener loses connectivity during a live session, when the listener reconnects, then the session shows as connected and the transcript becomes visible.
- `mute-toggle`: Given the user is in a live session, when the user mutes the session, then the control offers to unmute.
- `session-creation`: Given the user is on the new session form, when the user names the session and submits the form, then a confirmation that the session was created is visible.
