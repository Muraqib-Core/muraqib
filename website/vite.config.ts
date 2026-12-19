import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    // Inline the one Inter subset (~48 KB) into the CSS so the font never depends on a second request.
    assetsInlineLimit: 64 * 1024,
  },
});
