import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { defineConfig } from "vite";
import { packSurvey, unpackSurvey, surveyFields, type Survey } from "./src/survey-codec.ts";
import terrain from "./public/data/dem.json" with { type: "json" };

const surveys = new Map<Survey, Buffer>();

// File hosts often skip compression for binary responses. Keep the originals
// for older webviews, local development and the data export scripts.
export default defineConfig({
  base: "./",
  // Keep Three's stable code cacheable across changes to the city and UI.
  // Vite preloads the two modules in parallel with the application.
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            { name: "three-core", test: /three\/build\/three\.core\.js$/ },
            { name: "three-renderer", test: /three\/build\/three\.module\.js$/ },
          ],
        },
      },
    },
  },
  plugins: [{
    name: "compress-surveys",
    apply: "build",
    config() {
      for (const name of Object.keys(surveyFields) as Survey[]) {
        surveys.set(name, readFileSync(new URL(`./public/data/${name}.bin`, import.meta.url)));
      }
      const lengths = Object.fromEntries(Array.from(surveys, ([name, data]) => [name, data.length]));
      return { define: { __SURVEY__: JSON.stringify({ lengths, cols: terrain.cols }) } };
    },
    generateBundle() {
      for (const [name, data] of surveys) {
        const raw = new Int16Array(data.buffer, data.byteOffset, data.byteLength / 2);
        const packed = packSurvey(name, raw, terrain.cols);
        const source = gzipSync(packed, { level: 9 });
        const restored = unpackSurvey(name, packed, terrain.cols);
        if (!data.equals(Buffer.from(restored.buffer))) throw new Error(`Inexact ${name} compression`);
        this.emitFile({ type: "asset", fileName: `data/${name}-gzip.bin`, source });
      }
    },
  }],
});
