import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

const VIRTUAL_FIREBASE_CONFIG_ID = 'virtual:firebase-config';
const RESOLVED_VIRTUAL_FIREBASE_CONFIG_ID = `\0${VIRTUAL_FIREBASE_CONFIG_ID}`;

function resolveViteBasePath(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed === './') return './';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

export default defineConfig(() => {
  const base = resolveViteBasePath(process.env.VITE_BASE_PATH);
  return {
    ...(base ? {base} : {}),
    plugins: [
      react(),
      tailwindcss(),
      // Resolves firebase-applet-config.json optionally so fresh clones build and run
      // cleanly with VITE_FIREBASE_* env vars or ?demo=1 without a local JSON file.
      {
        name: 'optional-firebase-applet-config',
        resolveId(id: string): string | null {
          if (id === VIRTUAL_FIREBASE_CONFIG_ID) {
            return RESOLVED_VIRTUAL_FIREBASE_CONFIG_ID;
          }
          return null;
        },
        load(id: string): string | null {
          if (id !== RESOLVED_VIRTUAL_FIREBASE_CONFIG_ID) {
            return null;
          }
          if (process.env.VINNIEVIEW_IGNORE_FIREBASE_JSON === '1') {
            return 'export default null;';
          }
          const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
          if (!fs.existsSync(configPath)) {
            return 'export default null;';
          }
          try {
            const raw = fs.readFileSync(configPath, 'utf8');
            const parsed = JSON.parse(raw) as unknown;
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
              return 'export default null;';
            }
            return `export default ${JSON.stringify(parsed)};`;
          } catch {
            return 'export default null;';
          }
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
