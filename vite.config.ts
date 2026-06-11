import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// base "./" keeps the build relocatable so it deploys unchanged on Vercel,
// Cloudflare Pages, GitHub Pages (subpath), and HF Spaces static.
export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
});
