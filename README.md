# Apex

A GPS performance timer and lap timer for iPhone and Android, with the features of the Dragy and
Dragy Lap apps. It uses the XIAO ESP32-C6 GPS board ([XIAO-C6-Apex](https://github.com/rnguyen144/XIAO-C6-Apex)
firmware): GPS at 18 readings a second together with its motion sensor at 94. Not connected with Dragy in any way.

Expo SDK 58, React Native, TypeScript. Runs in the free **Expo Go** app.

## Start

1. Install Expo Go on the phone. Phone and PC on the same Wi-Fi.
2. Double-click `dev.cmd` and scan the QR code (iPhone: Camera app, Android: Expo Go). Node comes from `..\tools\node22`.
   On a fresh PC run `npm install` here first.
3. No board needed to try it: **Connect > Demo: drag strip** or **Demo: race track**.

`dev.cmd` needs the PC. The app is also published on Expo (project `@boomersenpai/apex-timer`), so it opens without it:
sign in to Expo Go with that account and pick Apex. Open it once with internet before you go to the track.

After a change, run `publish.cmd`. On another PC, log in once first: `npx eas-cli@latest login`.

## At the track

1. Fix the board firmly in the car; which way it points doesn't matter.
2. At home, with internet: open the map there and tap **Save** (map tiles), add the track, get the weather.
3. Shortly before you drive, open the app once with internet: it fetches the satellites' positions, which are good for about 2 hours.
4. Power the board and join the Wi-Fi **Apex** (password `apextimer1`). It has no internet: stay connected.
   On Android, turn mobile data off if it won't connect.
5. **Connect > Apex GPS board**. Wait for the green dot.
6. The first time, or after moving the board: stand still a few seconds, then drive a minute or two with stops, starts and turns.
   **Details > Motion sensor** shows when it has learned its place. Until then the GPS alone times the runs.

The XIAO-C6-GPS-IMU firmware in Wi-Fi host mode works too (network Mapache, same address), without slope from
vertical speed.

## What it does

| | |
|---|---|
| Drag | Finds runs by itself: standing starts, rolling starts and braking. 60 ft to 1 mile with trap speed, 0-60, 0-100, 60-130, 100-200 km/h, 60-0, 100-0 and more, plus your own speed or distance tests. Spoken results |
| Validity | Slope, GPS accuracy and data gaps are checked. Downhill of more than 1 % is not valid |
| Rollout | 1 ft rollout on or off, also afterwards |
| Weather | Density altitude and sea-level correction, from Open-Meteo or typed in |
| Timeslip | Charts of speed, g and height, map coloured by speed, power estimate, note, picture to share |
| Laps | Circuit or point to point, sectors, live gap to a reference lap, predicted time, ideal lap, best rolling lap. The reference is your best, or any saved lap, also a friend's |
| Tracks | Search by name with the shape from OpenStreetMap, set the line where you drive, or place lines on a recorded drive. Old drives can be timed again with new lines |
| Compare | 2 to 4 runs or laps: tables, speed, time gap, map, grip circle |
| Replay | Side by side on the map or in 3D, ¼ to 5 times speed |
| Map | Live position and trail, saved drives, satellite or street, works offline once saved |
| Video | Film with live numbers, or add GoPro/DJI/phone video. Plays back with speed, g, timer and track map |
| History | Search, filter, import, delete. Everything is saved by itself |
| Garage | Several cars with photo and details, performance report with progress |
| Leaderboard | On the phone: your runs and those friends send you |
| Export | Apex file, VBO, CSV, GPX, picture, full backup |

One video with the numbers in the picture: in the player, share the video and the overlay (`.ass`) to a PC,
select both and drop them on `tools\burn-overlay.cmd` (needs ffmpeg: `winget install Gyan.FFmpeg`).

## Limits

- The leaderboard is not online: that needs a server.
- Two cameras at once and burning the numbers in on the phone aren't possible in Expo Go.
- Video from another camera is lined up by hand ("It starts here").
- No OBD data and no battery level: the board has neither.
- Phone GPS gives about one reading a second. Times from it are marked not valid.

## How times are worked out

Speed is the receiver's Doppler speed, straight between readings; distance is its integral. The start of a run is
found between readings by extending the first moving ones back to zero. On **simulated** 18 Hz data with noise, 0-60
is off by 5 to 8 ms rms with rollout and 13 to 64 ms without (it depends on how the car launches), 60-130 by
about 8 ms, and lap times by at most 14 ms. `node tools/launch-study.ts` repeats the launch comparison.

### With the motion sensor

The sensor carries the speed from one GPS reading to the next and every GPS reading corrects it (`src/core/nav.ts`); how the
board is mounted is learned by comparing the two (`src/core/mount.ts`, after the viewer in XIAO-C6-GPS-IMU). A finished run is
worked out once more with the readings on both sides of every moment, and with the GPS delay that makes both agree. If they
don't agree, the GPS alone is used. The timeslip shows what the GPS alone would have said.

When the nose rises, by squatting or on a slope, gravity looks like acceleration to the sensor. The gyro feels it rise, so that is
taken off. GPS speed errors last about half a second (measured on the board), so readings close together count as one.

On **simulated** runs with such errors, slope, squat, a crooked mounting and an unknown GPS delay (rms error, 18 Hz):

| | GPS alone | With sensor |
|---|---|---|
| 0-60 mph, 1 ft rollout | 16 ms | 6 ms |
| 0-60 mph, no rollout | 59 ms | 8 ms |
| 60-130 mph | 20 ms | 9 ms |
| 1/4 mile, no rollout | 91 ms | 6 ms |

Hills that change during the run make the times without rollout less sure (about 15 ms).

On the map the place follows the speed, and the GPS position pulls it straight gently. Standing still it is held; it lets go once the
speed adds up to about a foot of real movement, sooner when the sensor feels steps.

**Real:** lying still by a window, the GPS wandered 36 m in a minute and claimed up to 3.1 m/s; with the sensor the app shows
0 m and 0 m/s (`test/still-real.txt`). A real drive hasn't been tried yet.

A GPS gap of up to 10 s is filled from the sensor, on the map and in a lap. A lap whose line was crossed in such a gap isn't valid.

### Quick start data

Orbits come from the German mapping agency BKG, free and without an account, and go to the receiver as u-blox MGA messages
(`src/core/orbits.ts`). Tried with the receiver's memory wiped, by a window with very weak signals (mostly under 25 dB-Hz): with fresh
data a 3D fix after 32 s in one try and none within 75 s in another; without data none in five tries of 60 to 90 s. Not yet tried outside.
From a PC: `node --no-warnings tools/orbits.mjs COM3`.

### Raw recordings

**GPS device > Raw recording** saves everything the board sends and shares the file. On the PC,
`node --no-warnings tools/replay.ts <file>` runs it through the same code: fix quality, what the map did, how the mounting was
learned, and every run with and without the sensor. The file shows where you were, so don't commit one.

## Tests

`test.cmd` runs the timing, lap, comparison and file tests on simulated drives, and the type check.
`node --no-warnings tools/fake-board.mjs drag 8181` stands in for the board: set the address in the app to `ws://<PC>:8181/`.

## Code

| | |
|---|---|
| `src/core` | Timing, laps, geometry, weather, exports. No phone code; runs in Node |
| `src/engine.ts` | Live side: GPS source to timers to saved recordings |
| `src/io` | GPS sources, storage, map tiles, online services. `*.web.ts` are browser versions for testing |
| `src/ui`, `src/screens` | Interface |
