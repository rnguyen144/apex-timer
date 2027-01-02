# Apex

A GPS performance timer, lap timer and engine data logger for iPhone and Android, with the features of the Dragy and
Dragy Lap apps. It uses the XIAO ESP32-C6 GPS board ([XIAO-C6-Apex](https://github.com/rnguyen144/XIAO-C6-Apex)
firmware): GPS at 18 readings a second together with its motion sensor at 94. A second board in the OBD port
([XIAO-C6-Apex-OBD](https://github.com/rnguyen144/XIAO-C6-Apex-OBD)) adds the engine data. Not connected with Dragy in any way.

Expo SDK 58, React Native, TypeScript. Runs in the free **Expo Go** app.

## Start

1. Install Expo Go on the phone. Phone and PC on the same Wi-Fi.
2. Double-click `dev.cmd` and scan the QR code (iPhone: Camera app, Android: Expo Go). Node comes from `..\tools\node22`.
   On a fresh PC run `npm install` here first.
3. No board needed to try it: **Try a simulated drive** (race track) or **Simulated drag strip**, both with engine data.

`dev.cmd` needs the PC. The app is also published on Expo (project `@mapachee/apex-timer`), so it opens without it:
sign in to Expo Go with that account and pick Apex. Open it once with internet before you go to the track.

After a change, run `publish.cmd`. On another PC, log in once first: `npx eas-cli@latest login`. It first builds the boards' firmware to put it into the app, so it needs PlatformIO and the folders XIAO-C6-Apex and XIAO-C6-Apex-OBD beside this one.

## At the track

1. Fix the board firmly in the car; which way it points doesn't matter.
2. At home, with internet: open the map there and tap **Save** (map tiles), add the track, get the weather.
3. Shortly before you drive, open the app once with internet: it fetches the satellites' positions, which are good for about 2 hours.
4. Power the board and join the Wi-Fi **Apex** (password `apextimer1`). It has no internet: stay connected.
   On Android, turn mobile data off if it won't connect.
5. Tap **Connect** on the Live tab, once: from then on the app connects by itself. Wait for the green dot.
6. The first time, or after moving the board: stand still a few seconds, then drive a minute or two with stops, starts and turns.
   The dot next to **Motion** in the top strip turns green when it has learned its place. Until then the GPS alone times the runs.
7. Optional: plug the OBD board into the car. It joins the same Wi-Fi by itself, and the strip shows **Car**.

An OBD board that still has the older XIAO-C6-OBD2 firmware (network **Mapache**, password `mapache123`) works on its own: join its network,
then **Setup > Board and GPS > Old OBD board (Mapache)**. It gives rpm, speed, throttle, load, coolant, intake air and manifold pressure;
place and speed come from the phone. Firmware from before December 19, which has no WebSocket, is read through its status page (`/stats`). The maker's own values, other requests and fault codes need the Apex firmware.

The XIAO-C6-GPS-IMU firmware in Wi-Fi host mode works too (network Mapache, same address), without slope from
vertical speed.

## What it does

Five tabs: **Live**, **Timing** (runs and laps), **Logs**, **Map**, **Setup**. The strip on top shows GPS, motion sensor, car and recording.

| | |
|---|---|
| Live | Speed, gear, rpm bar, any nine or more gauges you choose, peaks, a 30 s chart of whatever you tap, grip circle, warnings (spoken too) when something runs hot |
| Engine data | Standard OBD2 values of any car, the Porsche 987's own ones (wheel speeds, steering, brake pressure, yaw, oil pressure, knock), those of the BMW 3 Series F30, F31 and F34 (boost, torque, wheel speeds, brake and oil pressure, gearbox oil, tyres), those of the BMW Z4 G29 (the same and steering angle, ethanol content), or your own requests with a formula. Reads fault codes and the VIN; never clears or writes anything |
| Drive logs | Every drive is saved by itself, from moving off until two minutes after parking |
| Analysis | Any channels stacked with one cursor, zoomed by two fingers, by time or distance; X-Y plots; lowest, average and highest of the part shown; map coloured by any channel. Worked out: wheel power, torque, gear, boost, wheel slip, corner radius, slope, fuel use |
| Dyno | Power and torque curves from full-throttle pulls in one gear, several on top of each other |
| Drag | Finds runs by itself: standing starts, rolling starts and braking. 60 ft to 1 mile with trap speed, 0-60, 0-100, 60-130, 100-200 km/h, 60-0, 100-0 and more, plus your own speed or distance tests. Spoken results |
| Validity | Slope, GPS accuracy and data gaps are checked. Downhill of more than 1 % is not valid |
| Rollout | 1 ft rollout on or off, also afterwards |
| Weather | Density altitude and sea-level correction, from Open-Meteo or typed in |
| Timeslip | Charts of any signal (Choose signals), map coloured by speed, power estimate, note, picture to share |
| Laps | Circuit or point to point, sectors, live gap to a reference lap, predicted time, ideal lap, best rolling lap. The reference is your best, or any saved lap, also a friend's |
| Tracks | Search by name with the shape from OpenStreetMap, set the line where you drive, or place lines on a recorded drive. Old drives can be timed again with new lines |
| Compare | 2 to 4 runs or laps: tables, speed, time gap, any engine channel on top of each other, map, grip circle |
| Replay | Side by side on the map or in 3D, Â¼ to 5 times speed, with charts of any signals you choose moving along, from the car too, each on its own or together in one graph. The Live tab graphs several signals the same way |
| Map | Live position and trail, saved drives, satellite or street, works offline once saved |
| Video | Film with live numbers, or add GoPro/DJI/phone video. GoPro files line up by themselves. Plays back with speed, g, rpm, timer and track map |
| GoPro | With a camera board: start and stop, battery and card, recording by itself for runs, laps or drives, and the live picture with the numbers over it |
| Logs | Search, filter, import, delete. Everything is saved by itself |
| Garage | Several cars with photo and details, performance report with progress |
| Leaderboard | On the phone: your runs and those friends send you |
| Export | Apex file, VBO, CSV, GPX, picture, full backup |

One video with the numbers in the picture: in the player, share the video and the overlay (`.ass`) to a PC,
select both and drop them on `tools\burn-overlay.cmd` (needs ffmpeg: `winget install Gyan.FFmpeg`).

## Limits

- The leaderboard is not online: that needs a server.
- Two cameras at once and burning the numbers in on the phone aren't possible in Expo Go.
- Videos without GoPro data are lined up by hand ("It starts here").
- The GoPro control and live picture have not been tried with a real camera, a real camera board or an iPhone yet, only with stand-ins.
- A HERO11 can't send its live picture while it records; the picture pauses then. Its Wi-Fi has to be on 2.4 GHz.
- Wheel power is an estimate from speed, weight, slope and typical air drag. Set the car's weight.
- The OBD board and the BMW values have been tried in one car so far, a parked 2016 328i GT. The Porsche values come from a decode of the maker's tester. In a car that answers standard questions only when they go to every computer (BMW), fault code lists longer than two codes don't come through. That BMW also seems to answer either its own questions or the standard ones, not both, until the ignition has been off; the app asks its own first (`src/core/ownfirst.ts`).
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

### The log, and getting it to a PC

The app keeps a log by itself: every line from the board, once a second what the app makes of it (place on the map, speed, sensor,
hold-ups), what the map shows, what was tapped, and errors. Up to 150 MB, about 5 hours with the motion sensor; then the oldest goes.

1. PC: start `logs.cmd` and leave it open. Windows may ask once to allow Node on private networks.
2. Phone on the same home Wi-Fi: **Setup > Log to a PC > Find my PC**. Needed once.

From then on the log, recordings, cars and tracks are copied whenever the app is open and the PC is in reach. On the Apex Wi-Fi it
waits. Everything lands in `C:\Ryan\apex-logs`, outside all repos because it shows where you were. Without a PC: **Share the newest part**.

Away from home: start `logs-outside.cmd` instead. It needs `cloudflared.exe` in `C:\Ryan\tools\cloudflared` and shows a link to paste in the
app (also in `C:\Ryan\apex-logs\link.txt`). The log then goes over the internet through a Cloudflare tunnel, some 25 MB an hour. The link changes at every
start and holds a secret key; without it the receiver refuses everything, and it never gives out what it holds, only names and sizes.

    node tools/log-read.mjs                the newest file summed up
    node tools/log-read.mjs 5 events       the newest five, with everything that happened
    node tools/log-read.mjs 1 states fused   the state lines that contain "fused"; also: gps, board

### Raw recordings

**Setup > Board and GPS > More > Raw recording** saves everything the board sends and shares the file. On the PC,
`node --no-warnings tools/replay.ts <file>` runs it through the same code: fix quality, what the map did, how the mounting was
learned, and every run with and without the sensor. The file shows where you were, so don't commit one.

## Engine data

The app sends the OBD board a list of requests; the board keeps it and polls it by itself from power-up. Answers come through the GPS
board with the time they were asked, on the same clock as GPS and motion. `src/core/obd.ts` holds the requests and formulas,
`src/core/channels.ts` everything worked out from them. The Porsche formulas come from PIWIS-9x7-decode.
The BMW ones come from the DBCs of CSS Electronics, converted from [OBDb/BMW-3-Series](https://github.com/OBDb/BMW-3-Series) and [OBDb/BMW-Z4](https://github.com/OBDb/BMW-Z4)
([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)); a selection, rewritten as code. They need OBD firmware 1.1, which knows BMW's addressing. With 1.2 several computers are asked at the same time, and the app tries out how many values in one question bring the most per second.
The Toyota Prius Prime ones (2017 to 2022) come from CSS Electronics' DBCs too, converted from [OBDb/Toyota-Prius-Prime](https://github.com/OBDb/Toyota-Prius-Prime) (CC BY-SA 4.0); checked against that project's recorded answers of a 2020 car, not yet tried in a car. Tyres need OBD firmware 1.1.
`src/core/mapache.ts` translates the lines of the older firmware.

## Updating the boards

Setup, Firmware shows which version each board has and installs the one that came with the app, over the boards' own Wi-Fi; no internet needed.
The app calls it done only when the board has restarted, reports the new version and kept running for 20 s. A board whose new firmware doesn't
start goes back to the old one by itself. The GPS board can take updates from any version, the OBD board from 1.3 on (that one goes on over USB).

## GoPro control and live picture

A third XIAO ([XIAO-C6-Apex-CAM](https://github.com/rnguyen144/XIAO-C6-Apex-CAM)) works the camera; the GPS board needs firmware 1.5.
Everything is under **Setup > GoPro**. Commands are numbered and repeated until the camera board confirms them
(`src/core/camera.ts`). The camera's clock is set each time it connects.

The picture is H.264 in an MPEG transport stream. Expo Go has no player for that without seconds of delay, so a web view takes it
apart and decodes it with WebCodecs (`src/core/player.ts`), which needs iOS 16.4. After a lost packet it waits for the next key picture.
**Setup > GoPro > Test the player** shows whether a phone can do it, without any board.

## GoPro videos

`src/core/gopro.ts` reads the telemetry track (GPMF) in the MP4, never the picture. With GPS it fits the camera's speed onto the
recording; a camera without GPS (HERO12) is fitted by the forces and turning it felt. If no place fits clearly better than all others, it says so.
Reading was checked with GoPro's sample files; the fitting only with simulated drives (within 0.05 s with GPS, 0.12 s without).
Add the file straight from the camera: some apps strip the data.

## Tests

`test.cmd` runs the timing, lap, comparison and file tests on simulated drives, and the type check.
`node --no-warnings tools/fake-board.mjs drag 8181` stands in for the board: set the address in the app to `ws://<PC>:8181/`
(**Setup > Board and GPS > More**). It also plays the car. `tools/fake-obd.mjs` stands in for the OBD board on the real Wi-Fi. The first one also plays a camera board with a GoPro, picture included (port + 1).

## Code

| | |
|---|---|
| `src/core` | Timing, laps, geometry, weather, exports. No phone code; runs in Node |
| `src/engine.ts` | Live side: GPS source to timers to saved recordings |
| `src/io` | GPS sources, storage, map tiles, online services. `*.web.ts` are browser versions for testing |
| `src/ui`, `src/screens` | Interface |
