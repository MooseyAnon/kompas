# Companion

The Taste companion is a pixel-art character drawn by
[lottie-web](https://github.com/airbnb/lottie-web). She uses its light
(expression-free) player, because the app's Content Security Policy doesn't
allow `eval`.

| File | What it is |
|---|---|
| `rig.json` | Lottie animation of her body: 15 layers at 30fps, 180 frames. The markers name three loops: `idle`, `walk` and `idle-alternate` (the fidget). Her head layer is an empty socket that a hood attaches to. |
| `hoods.json` | One entry per hood: the Lottie layer that goes on the head socket, plus its image size. Each layer is a still image with a silhouette mask traced round the pixel art. The traced outline is why the file is long. |
| `art/` | The PNGs the layers draw: `body.png` and one `hood-*.png` per hood. |
| `rig.ts` | `companionAnimation(hood)` copies the rig, points it at the PNGs and slots the chosen hood's layer in above the face. `SEGMENTS` gives the frame ranges of the three loops. |
| `hoods.ts` | The hood list shown in the picker, and the saved pick (`kompas.taste.hood` in local storage). |
| `Companion.tsx` | Plays one hood: idle with a fidget every few loops, walking, or held still. It also shows the still frame when reduced motion is on. |
| `HoodPicker.tsx` | Character select: slide through the hoods with the arrows, the arrow keys or a swipe. |
| `Pose.tsx` | Plays a one-off pose that loops on its own, like `tomato-cheek` (hands on her cheeks, blinking) on the caught-up card. |
| `poses/` | The poses: `tomato-dance.gif` for onboarding, and `tomato-cheek.json` with its PNG for `Pose`. |

To add a hood, put its PNG in `art/` and add its layer to `hoods.json`.
Give the layer the same `ind` and `parent` as the other hoods, then add the
hood to `HOODS` and `HOOD_ART`.
