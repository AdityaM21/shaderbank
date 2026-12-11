import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { dialkit } from "dialkit/vite";

export default defineConfig({
  plugins: [react(), dialkit()],
});
