# Wake-Word-Modelle (openWakeWord, lokal)

Dieser Ordner wird unter `/models/wake-word/` ausgeliefert. Die Erkennung läuft im Browser des Wanddisplays
(onnxruntime-web, WASM). Es braucht keinen Schlüssel und keine Internetverbindung.

## Dateien (Namen exakt so)

| Datei | Zweck |
| --- | --- |
| `melspectrogram.onnx` | Merkmale aus dem Ton (gleich für jedes Wort) |
| `embedding_model.onnx` | Einbettung der Merkmale (gleich für jedes Wort) |
| `hey_onehome.onnx` | das trainierte Modell für „Hey OneHome“ |

`melspectrogram.onnx` und `embedding_model.onnx` stammen aus den Releases des Projekts openWakeWord
(`github.com/dscripka/openWakeWord`, Assets der Release `v0.5.1`). `hey_onehome.onnx` wird mit dem
Trainings-Notebook von openWakeWord für den Satz „Hey OneHome“ erzeugt (synthetische Stimmen, kein eigenes
Aufnehmen nötig). Ein anderes Modell geht über denselben Dateinamen oder `modelFile` im Adapter.

## Prüfung der Pipeline mit den echten Modellen (Offline, Windows-Stimmen)

Die Merkmals-Pipeline (`src/agent/openWakeWord.ts`) wurde mit diesen drei Dateien gegen Sprachausgabe getestet
(je 2 s Stille davor und danach, größter Score): englisch ausgesprochenes „Hey OneHome“ (Zira) etwa 0,79 bis 0,81;
andere Sätze und deutsche Aussprache (Hedda: „Hey OneHome“ 0,006 bis 0,16) deutlich darunter, „Wie wird das Wetter“
und „Hey Google“ etwa 0,001. Heißt: das Modell erkennt die englische Aussprache („Hey Ohn-Hohm“); ein deutsch
ausgesprochenes „Hey Wan-Home“ schlägt kaum an. Das echte Verhalten am Mikrofon des Wanddisplays ist damit nicht belegt.

## Was nicht hier liegt

Die Laufzeitdateien von onnxruntime-web (`ort/ort-wasm-simd-threaded.mjs` und `.wasm`) legt der Build aus
`node_modules` selbst unter `/models/wake-word/ort/` ab. Dort nichts von Hand ablegen.

## Verhalten

- Fehlt eine der drei Dateien, meldet der Detektor „kein Modell“ und lauscht nicht. Es wird nichts nachgeladen.
- Die Dateien müssen im Repo liegen (Docker baut aus dem Repo), danach `./scripts/update-rpi.sh`.
- Der Schwellenwert (Standard 0,5) steht im Admincenter unter „KI-Assistent › Wake-Word“.
