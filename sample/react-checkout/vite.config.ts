import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Source maps let the recorder map a production build back to src/*.tsx.
export default defineConfig({ plugins: [react()], build: { sourcemap: true } });
