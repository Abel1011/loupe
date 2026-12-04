# Product: Loupe

Loupe is a template for apps where a phone becomes a magic lens over a big screen (laptop, TV, projector). The big screen shows one shared picture for everybody. Each phone pointed at it sees its own secret layer, glued to the screen in perspective, and can act on it.

## Who uses it

- **App authors** build on the template. An app only brings its content: what the screen draws and what each phone's layer shows.
- **Players** open the screen page on a big display and join from their phones by scanning a QR code. Nothing is installed on the phone.

## What the library owns

The hard parts live in the reusable library, not in apps:

- finding the screen with the camera;
- computing the homography every frame;
- the shared room;
- touch and sensors;
- the optional Features below, which an app turns on by name.

## Basic features

1. **Screen page**: shows the app's scene, a frame the phone can find (a light strip of corner markers around the whole window), and a QR code to join. The **Q** key hides and shows the QR code.
2. **Lens page (phone)**: the camera finds the screen and computes the homography every frame, draws the app's layer glued to the screen, and maps touches to scene coordinates (touch what you see).
3. **Room**: a small relay server (static files and WebSocket rooms) joins the screen and the phones. Each app talks on its own channel. A room can have up to three screen pages, each with its own markers (see Several screens).
4. **Simulator**: the screen and simulated phone cameras side by side, to develop and test without a real phone. Tools: up to three phones in the same room, camera sliders (distance, turn, tilt, rotate) and pose presets, hand shake, a hand in front of the screen, wand gestures (flick, twist, shake), a blow into the microphone, and the realistic camera.
5. **App contract**: an app is one module with a fixed, validated shape: `id`, `scene`, `screen`, `lens`, and an optional `features` list.
6. **App api**: what an app can call from its `setup`, `draw` and handlers.
   - On both pages: `scene`, `audio` (sound starts off), `screenNumber()`, `features` (the api of each Feature that started).
   - Screen: `roomId`, `phones()`, `phoneColor(phoneId)`, `sendToPhone`, `sendToAll`, `sendRetained`.
   - Lens: `phoneId()`, `screens()`, `sendToHost`, `buttonSlot`, `tracking()`, `toScene`, `toCss`, `viewCenter()`, `pose()`, `myColor()`.
7. **Several screens per room**: more than one screen page can join the same room (open the next screen page with the room's id). Each screen runs its own copy of the app and has its own markers. A phone follows the screen it sees, and the app learns which one with `screenNumber()`, `screens()` and `onScreenChange`.

## Features

Optional capabilities. Each one lives in its own folders, loads only when an app lists it in `features`, and works through the library's extension points. There are 20 in `FEATURE_REGISTRY`; 19 are for apps and `realistic-camera` is turned on in the Simulator.

**View and controls**

| Feature | What it does |
|---|---|
| `thumb` | Thumb-reach layout of the phone's buttons and tools, with a switch-hand tool and a restyle option. |
| `zoom` | Freeze the camera view and zoom in up to six times. |
| `sharp` | A sharp copy of the screen's scene sent to the phones and drawn in perspective under the layer, so small text can be read from far away. |
| `numbers` | A panel of live numbers (fps, markers, tracking) on the lens and the screen; the **D** key on the screen. |

**Drawing and pointing**

| Feature | What it does |
|---|---|
| `draw` | A drawing board: draw on the big screen with a finger, in the phone's colour, with erase, size and colour tools. The **C** key clears the screen. |
| `wand` | Aim the phone like a Wii pointer, with a gyroscope bridge when the screen leaves the picture, flick, twist and shake gestures, and a touchpad for when the camera cannot see the screen. |
| `aim` | A crosshair to shoot or point with, aimed by the phone or steered with arrow buttons. |

**Sensors and devices**

| Feature | What it does |
|---|---|
| `mic` | Blow into the phone: blow start, strength and end events. Audio is measured on the phone and dropped. |
| `tilt` | Roll and pitch of the phone, like a steering wheel, with a calibrate control. |
| `flashlight` | The phone's torch as a button. |
| `clock` | One shared clock for the screen and every phone, to make things happen at the same moment. |

**Tracking and markers**

| Feature | What it does |
|---|---|
| `marker-size` | The screen grows and shrinks its markers by how well the phones see them. The **+** and **-** keys step the size by hand. |
| `faint-markers` | Draw the markers in two low-contrast colours of the app so the frame blends into the scene. |
| `picture-tracking` | Phones find the screen by its own picture; the markers come back only as a backup. |
| `realistic-camera` | Simulator only: blur, noise and vignette on the simulated camera. |

**3D**

| Feature | What it does |
|---|---|
| `layer3d` | A 3D layer (three.js) glued to the screen, with the phone's pose from the homography. It needs WebGL 2. |
| `showcase` | 3D objects a player pulls out of the screen, scales and turns in the hand, and drops in the room. Needs `layer3d`, which loads first. |

**Class, measure and language**

| Feature | What it does |
|---|---|
| `class-mode` | The screen asks a question, each phone aims at its answer and presses a button, and the screen shows a dot per phone. |
| `measure` | A guided run that measures how well tracking works on a phone and sends a small summary to the screen, which stores it and offers a JSON download. |
| `language` | Each phone picks the language it reads in; the screen counts the languages being read. |

## Controls

| Control | When |
|---|---|
| Touch what you see (main) | The camera sees the screen and the thing is in the picture: tap, drag, pinch, twist. |
| Aim with the phone (crosshair) | Actions like shooting, phone held steady. The `aim` and `wand` Features. |
| Buttons within thumb reach | Actions with no place on the screen. The `thumb` Feature places them. |
| Laptop-style touchpad | When the camera cannot see the screen. The `wand` Feature's touchpad. |

"Touch what you see" is the default. Use the others only when it does not fit.

## Product rules

- The camera picture stays on the phone. The relay carries small messages, plus pictures of the screen's own scene when a feature needs them (the `sharp` Feature sends a picture of the scene; `picture-tracking` sends a fingerprint of it). Never send camera frames over the network.
- Sound starts off.
