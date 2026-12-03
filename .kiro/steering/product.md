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
- touch and sensors.

## Basic features

1. **Screen page**: shows the app's scene, a frame the phone can find (corner markers), and a QR code to join.
2. **Lens page (phone)**: the camera finds the screen and computes the homography every frame, draws the app's layer glued to the screen, and maps touches to scene coordinates (touch what you see).
3. **Room**: a small relay server (static files and WebSocket rooms) joins the screen and the phones. Each app talks on its own channel.
4. **Simulator**: the screen and a simulated phone camera side by side, to develop and test without a real phone.
5. **App contract**: an app is one module with a fixed, validated shape.

## Later capabilities

Not in scope until asked for: tracking by picture, a sharp copy of the screen, a wand and touchpad, a drawing board, microphone (blow), motion sensors, a 3D layer, UI components.

## Controls

| Control | When |
|---|---|
| Touch what you see (main) | The camera sees the screen and the thing is in the picture: tap, drag, pinch, twist. |
| Aim with the phone (crosshair) | Actions like shooting, phone held steady. |
| Buttons within thumb reach | Actions with no place on the screen. |
| Laptop-style touchpad | When the camera cannot see the screen. |

"Touch what you see" is the default. Use the others only when it does not fit.

## Product rules

- The camera picture stays on the phone. The relay carries small messages, plus pictures of the screen's own scene when a feature needs them. Never send camera frames over the network.
- Sound starts off.