import React, { useRef, useState } from "react";
import {
  Image,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { analyzeMealFrame, imageDataUrlFromPhoto } from "./src/apiClient";
import { classifyFoodFrame, gateProviders } from "./src/semanticFoodGate";

const hiddenOptions = ["oil", "butter", "cream", "dressing", "sugar"];
const portions = ["small", "regular", "large"];

export default function App() {
  const cameraRef = useRef(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [photoUri, setPhotoUri] = useState(null);
  const [mealHint, setMealHint] = useState("");
  const [portion, setPortion] = useState("regular");
  const [hiddenAdds, setHiddenAdds] = useState([]);
  const [percentEaten, setPercentEaten] = useState(100);
  const [isCapturing, setIsCapturing] = useState(false);
  const [apiBaseUrl, setApiBaseUrl] = useState("http://10.0.0.58:4174");
  const [gateProvider, setGateProvider] = useState(gateProviders.tflite);
  const [vlmModel, setVlmModel] = useState("");
  const [imageDataUrl, setImageDataUrl] = useState("");
  const [gateResult, setGateResult] = useState(null);
  const [analysis, setAnalysis] = useState(null);
  const [error, setError] = useState("");
  const [isAnalyzing, setIsAnalyzing] = useState(false);

  async function captureAndClassify() {
    if (!cameraRef.current || isCapturing) return;
    setIsCapturing(true);
    setError("");
    setAnalysis(null);
    setGateResult(null);
    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.58,
        base64: true,
        skipProcessing: true,
      });
      setPhotoUri(photo.uri);
      const nextImageDataUrl = imageDataUrlFromPhoto(photo);
      setImageDataUrl(nextImageDataUrl);
      const result = await classifyFoodFrame({
        provider: gateProvider,
        apiBaseUrl,
        imageDataUrl: nextImageDataUrl,
      });
      setGateResult(result);
    } catch (captureError) {
      setError(captureError.message);
    } finally {
      setIsCapturing(false);
    }
  }

  async function analyzeNutrition() {
    if (!imageDataUrl || (!gateResult?.shouldAnalyze && !gateResult?.requiresModel) || isAnalyzing) return;
    setIsAnalyzing(true);
    setError("");
    try {
      const result = await analyzeMealFrame({
        apiBaseUrl,
        imageDataUrl,
        mealHint,
        portion,
        hiddenAdds,
        percentEaten,
        gateResult,
        model: vlmModel || undefined,
      });
      setAnalysis(result);
    } catch (analysisError) {
      setError(analysisError.message);
    } finally {
      setIsAnalyzing(false);
    }
  }

  function toggleHidden(option) {
    setHiddenAdds((current) =>
      current.includes(option) ? current.filter((item) => item !== option) : [...current, option],
    );
  }

  if (!permission) {
    return <View style={styles.centered} />;
  }

  if (!permission.granted) {
    return (
      <SafeAreaView style={styles.centered}>
        <Text style={styles.title}>MealScan MVP</Text>
        <Text style={styles.muted}>Camera access is needed to scan a meal.</Text>
        <Pressable style={styles.primaryButton} onPress={requestPermission}>
          <Text style={styles.primaryText}>Allow camera</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.app}>
      <StatusBar barStyle="dark-content" />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <View>
            <Text style={styles.eyebrow}>MealScan MVP</Text>
            <Text style={styles.title}>Camera meal scan</Text>
          </View>
          <Text style={styles.status}>
            {gateResult ? `${Math.round(gateResult.confidence * 100)}% ${gateResult.label}` : "Gate idle"}
          </Text>
        </View>

        <View style={styles.cameraFrame}>
          <CameraView ref={cameraRef} style={styles.camera} facing="back" />
        </View>

        <Pressable style={styles.primaryButton} onPress={captureAndClassify}>
          <Text style={styles.primaryText}>{isCapturing ? "Checking..." : "Check frame"}</Text>
        </Pressable>

        <View style={styles.panel}>
          <Text style={styles.label}>VLM Model</Text>
          <TextInput
            value={vlmModel}
            onChangeText={setVlmModel}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="default (nemotron-omni-30b)"
            placeholderTextColor="#8a8f96"
            style={styles.input}
          />

          <Text style={styles.label}>Backend URL</Text>
          <TextInput
            value={apiBaseUrl}
            onChangeText={setApiBaseUrl}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="http://10.0.0.58:4174"
            placeholderTextColor="#8a8f96"
            style={styles.input}
          />

          <Text style={styles.label}>Gate provider</Text>
          <View style={styles.row}>
            <Pressable
              style={[styles.chip, gateProvider === gateProviders.tflite && styles.chipSelected]}
              onPress={() => setGateProvider(gateProviders.tflite)}
            >
              <Text
                style={[
                  styles.chipText,
                  gateProvider === gateProviders.tflite && styles.chipTextSelected,
                ]}
              >
                TFLite
              </Text>
            </Pressable>
            <Pressable
              style={[styles.chip, gateProvider === gateProviders.backendDebug && styles.chipSelected]}
              onPress={() => setGateProvider(gateProviders.backendDebug)}
            >
              <Text
                style={[
                  styles.chipText,
                  gateProvider === gateProviders.backendDebug && styles.chipTextSelected,
                ]}
              >
                Debug backend
              </Text>
            </Pressable>
          </View>

          <Text style={styles.label}>Meal hint</Text>
          <TextInput
            value={mealHint}
            onChangeText={setMealHint}
            placeholder="chicken bowl, pasta, salad"
            placeholderTextColor="#8a8f96"
            style={styles.input}
          />

          <Text style={styles.label}>Portion</Text>
          <View style={styles.row}>
            {portions.map((item) => (
              <Pressable
                key={item}
                style={[styles.chip, portion === item && styles.chipSelected]}
                onPress={() => setPortion(item)}
              >
                <Text style={[styles.chipText, portion === item && styles.chipTextSelected]}>
                  {item}
                </Text>
              </Pressable>
            ))}
          </View>

          <Text style={styles.label}>Hidden calories</Text>
          <View style={styles.row}>
            {hiddenOptions.map((item) => {
              const selected = hiddenAdds.includes(item);
              return (
                <Pressable
                  key={item}
                  style={[styles.chip, selected && styles.chipSelected]}
                  onPress={() => toggleHidden(item)}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{item}</Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.label}>Percent eaten</Text>
          <View style={styles.row}>
            {[50, 75, 100].map((item) => (
              <Pressable
                key={item}
                style={[styles.chip, percentEaten === item && styles.chipSelected]}
                onPress={() => setPercentEaten(item)}
              >
                <Text style={[styles.chipText, percentEaten === item && styles.chipTextSelected]}>
                  {item}%
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {error ? (
          <View style={styles.errorPanel}>
            <Text style={styles.noteTitle}>Classifier error</Text>
            <Text style={styles.muted}>{error}</Text>
          </View>
        ) : null}

        {gateResult && (
          <View style={styles.result}>
            <View style={styles.resultHead}>
              <View style={styles.resultCopy}>
                <Text style={styles.resultTitle}>{gateTitle(gateResult)}</Text>
                <Text style={styles.gateLabel}>{Math.round(gateResult.confidence * 100)}%</Text>
                <Text style={styles.muted}>
                  {gateResult.foodType || gateResult.analysisMode} via {gateResult.source}
                  {gateResult.tokenSpend ? " / token-spending debug" : " / no token spend"}
                </Text>
              </View>
              {photoUri && <Image source={{ uri: photoUri }} style={styles.photo} />}
            </View>

            <View style={styles.notePanel}>
              <Text style={styles.noteTitle}>Identification</Text>
              <Text style={styles.muted}>
                {(gateResult.reasons || []).join(" ") ||
                  (gateResult.shouldAnalyze
                    ? "The frame is eligible for nutrition analysis."
                    : "Skipped nutrition analysis for this frame.")}
              </Text>
            </View>

            {(gateResult.shouldAnalyze || gateResult.requiresModel) && (
              <Pressable style={styles.secondaryButton} onPress={analyzeNutrition}>
                <Text style={styles.secondaryText}>
                  {isAnalyzing
                    ? "Analyzing..."
                    : gateResult.requiresModel
                      ? "Analyze with VLM"
                      : "Analyze nutrition"}
                </Text>
              </Pressable>
            )}
          </View>
        )}

        {analysis && (
          <View style={styles.result}>
            <View style={styles.resultHead}>
              <View style={styles.resultCopy}>
                <Text style={styles.resultTitle}>{analysis.label}</Text>
                <Text style={styles.calories}>{Math.round(Number(analysis.calories || 0))} kcal</Text>
                <Text style={styles.muted}>
                  {analysis.nutritionSource} / {analysis.resolutionStatus}
                </Text>
              </View>
              {photoUri && <Image source={{ uri: photoUri }} style={styles.photo} />}
            </View>

            <View style={styles.macroGrid}>
              <Macro label="Protein" value={`${Math.round(Number(analysis.macros?.protein || 0))}g`} />
              <Macro label="Carbs" value={`${Math.round(Number(analysis.macros?.carbs || 0))}g`} />
              <Macro label="Fat" value={`${Math.round(Number(analysis.macros?.fat || 0))}g`} />
              <Macro label="Fiber" value={`${Math.round(Number(analysis.macros?.fiber || 0))}g`} />
            </View>

            <View style={styles.notePanel}>
              <Text style={styles.noteTitle}>Provenance</Text>
              <Text style={styles.muted}>{analysis.notes || "No extra notes."}</Text>
            </View>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function gateTitle(result) {
  if (result?.label === "food") return "Food-like frame";
  if (result?.label === "not_food") return "No food";
  if (result?.requiresModel) return "Local gate needs model";
  return "Gate uncertain";
}

function Macro({ label, value }) {
  return (
    <View style={styles.macro}>
      <Text style={styles.macroLabel}>{label}</Text>
      <Text style={styles.macroValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  app: {
    flex: 1,
    backgroundColor: "#f5f7f3",
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 16,
    padding: 24,
    backgroundColor: "#f5f7f3",
  },
  content: {
    padding: 16,
    gap: 14,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  eyebrow: {
    color: "#115342",
    fontSize: 12,
    fontWeight: "800",
    textTransform: "uppercase",
  },
  title: {
    color: "#202124",
    fontSize: 28,
    fontWeight: "900",
  },
  status: {
    borderWidth: 1,
    borderColor: "#dedbd4",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 7,
    color: "#6b6f76",
    backgroundColor: "#fffdfa",
  },
  cameraFrame: {
    height: 420,
    overflow: "hidden",
    borderRadius: 8,
    backgroundColor: "#202124",
  },
  camera: {
    flex: 1,
  },
  primaryButton: {
    minHeight: 48,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#1d7460",
  },
  primaryText: {
    color: "#fff",
    fontWeight: "800",
    fontSize: 16,
  },
  secondaryButton: {
    minHeight: 46,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#202124",
  },
  secondaryText: {
    color: "#fff",
    fontWeight: "800",
  },
  panel: {
    borderWidth: 1,
    borderColor: "#dedbd4",
    borderRadius: 8,
    backgroundColor: "#fffdfa",
    padding: 14,
    gap: 10,
  },
  label: {
    color: "#6b6f76",
    fontWeight: "800",
  },
  input: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: "#dedbd4",
    borderRadius: 8,
    paddingHorizontal: 12,
    color: "#202124",
    backgroundColor: "#ffffff",
  },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  chip: {
    minHeight: 38,
    borderWidth: 1,
    borderColor: "#dedbd4",
    borderRadius: 8,
    paddingHorizontal: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#f5f7f3",
  },
  chipSelected: {
    backgroundColor: "#1d7460",
    borderColor: "#1d7460",
  },
  chipText: {
    color: "#202124",
    fontWeight: "700",
  },
  chipTextSelected: {
    color: "#ffffff",
  },
  result: {
    borderWidth: 1,
    borderColor: "#dedbd4",
    borderRadius: 8,
    backgroundColor: "#fffdfa",
    padding: 14,
    gap: 12,
  },
  resultHead: {
    flexDirection: "row",
    gap: 12,
  },
  resultCopy: {
    flex: 1,
  },
  resultTitle: {
    color: "#202124",
    fontSize: 17,
    fontWeight: "800",
  },
  calories: {
    color: "#202124",
    fontSize: 42,
    fontWeight: "900",
  },
  gateLabel: {
    color: "#202124",
    fontSize: 40,
    fontWeight: "900",
  },
  muted: {
    color: "#6b6f76",
    lineHeight: 20,
  },
  photo: {
    width: 112,
    height: 112,
    borderRadius: 8,
  },
  macroGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  macro: {
    minWidth: "47%",
    flex: 1,
    borderWidth: 1,
    borderColor: "#dedbd4",
    borderRadius: 8,
    backgroundColor: "#f5f7f3",
    padding: 10,
  },
  macroLabel: {
    color: "#6b6f76",
    fontSize: 12,
  },
  macroValue: {
    color: "#202124",
    fontSize: 18,
    fontWeight: "900",
  },
  notePanel: {
    borderWidth: 1,
    borderColor: "#dedbd4",
    borderRadius: 8,
    padding: 10,
    backgroundColor: "#eaf2ec",
  },
  errorPanel: {
    borderWidth: 1,
    borderColor: "#d89a8d",
    borderRadius: 8,
    padding: 10,
    backgroundColor: "#fff0ed",
  },
  noteTitle: {
    color: "#202124",
    fontWeight: "900",
    marginBottom: 4,
  },
});
