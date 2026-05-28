# MealScan Mobile MVP

This is the Expo/React Native starting point for the phone app.

## Run

```powershell
npm install
npm run start
```

Open it with Expo Go, a development build, or an emulator.

## Current behavior

- Requests camera permission.
- Captures a meal photo.
- Tries the `TFLite` semantic gate first, which is the intended no-token path.
- Fails closed if the native TFLite frame preprocessor is not available.
- Lets the user switch to `Debug backend` when intentionally testing the VLM gate.
- Allows `Analyze with VLM` after a TFLite-preprocessor miss so Expo Go remains testable.
- Lets the user add a dish hint, portion size, hidden-calorie flags, and percent eaten before nutrition analysis.

The app includes the TFLite model asset, but Expo Camera photo captures provide JPEG bytes, not decoded RGB tensors. The previous fake JPEG-byte parser was removed because it produced invalid classifier inputs. The production path needs a native frame processor that passes decoded pixels to `react-native-fast-tflite`.

## Production camera path

Expo Camera is the lowest-friction MVP capture path. For live food/no-food detection, use:

```text
react-native-vision-camera
-> frame processor at 1-2 FPS
-> quantized MobileNet/EfficientNet Lite or tiny YOLO model
-> capture only when food score is stable
```

The local model should only decide whether a meal is worth analyzing. The deeper nutrition estimate should use a larger model plus nutrition database retrieval.
