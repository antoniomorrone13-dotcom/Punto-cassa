import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import {transform as lightningTransform} from 'lightningcss';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

const LEGACY_CHROME_TARGETS = {
  chrome: 80 << 16,
  android: 80 << 16,
};

function unwrapCssLayers(css: string): string {
  let result = css.replace(/@layer\s+[^{;]+;/g, '');
  while (true) {
    const match = result.match(/@layer\s+[^{;]+\{/);
    if (!match || match.index === undefined) break;
    const start = match.index;
    const braceStart = start + match[0].length - 1;
    let depth = 0;
    let end = braceStart;
    for (; end < result.length; end++) {
      if (result[end] === '{') depth++;
      else if (result[end] === '}') {
        depth--;
        if (depth === 0) break;
      }
    }
    if (depth !== 0) break;
    const inner = result.slice(braceStart + 1, end);
    result = result.slice(0, start) + inner + result.slice(end + 1);
  }
  return result;
}

function downlevelCssForLegacyChrome(
  css: string,
  filename: string,
  minify: boolean
): string {
  const unwrapped = unwrapCssLayers(css);
  const transformed = lightningTransform({
    filename,
    code: Buffer.from(unwrapped),
    minify,
    targets: LEGACY_CHROME_TARGETS,
  }).code.toString();

  // Strip lab()/oklch()/oklab()/lch() overrides on CSS custom properties
  // right after their sRGB hex/rgb fallback, so Chrome < 111 keeps the hex value.
  return transformed.replace(
    /(--[a-zA-Z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8}|rgba?\([^)]+\))\s*;\s*\1\s*:\s*(?:lab|oklch|oklab|lch)\([^)]+\)/g,
    '$1:$2'
  );
}

function legacyChromeCssCompat(): Plugin {
  let isBuild = false;
  return {
    name: 'legacy-chrome-css-compat',
    enforce: 'post',
    configResolved(config) {
      isBuild = config.command === 'build';
    },
    transform(code, id) {
      const cleanId = id.split('?')[0];
      if (
        !cleanId.endsWith('.css') ||
        id.includes('/.vite/') ||
        /[?&](?:raw|url)\b/.test(id)
      ) {
        return;
      }

      // In Vite dev mode, vite:css-post wraps CSS into a JS module containing
      // `import { updateStyle as ... }` and `const __vite__css = "..."`.
      const viteCssVarMatch = code.match(
        /const __vite__css = ("(?:\\.|[^"\\])*")/
      );
      if (viteCssVarMatch) {
        const rawCss = JSON.parse(viteCssVarMatch[1]) as string;
        const downleveled = downlevelCssForLegacyChrome(rawCss, cleanId, isBuild);
        return {
          code: code.replace(viteCssVarMatch[1], () => JSON.stringify(downleveled)),
          map: null,
        };
      }

      const inlineDefaultMatch = code.match(
        /^\s*export default ("(?:\\.|[^"\\])*")\s*;?\s*$/
      );
      if (inlineDefaultMatch) {
        const rawCss = JSON.parse(inlineDefaultMatch[1]) as string;
        const downleveled = downlevelCssForLegacyChrome(rawCss, cleanId, isBuild);
        return {
          code: `export default ${JSON.stringify(downleveled)}`,
          map: null,
        };
      }

      // Never pass already-compiled JS modules to Lightning CSS.
      if (
        /^\s*(?:import|export)\s+/.test(code) ||
        code.includes('__vite__updateStyle')
      ) {
        return;
      }

      return {
        code: downlevelCssForLegacyChrome(code, cleanId, isBuild),
        map: null,
      };
    },
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type === 'asset' && item.fileName.endsWith('.css')) {
          const source =
            typeof item.source === 'string'
              ? item.source
              : Buffer.from(item.source).toString('utf8');
          item.source = downlevelCssForLegacyChrome(
            source,
            item.fileName,
            true
          );
        }
      }
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      legacyChromeCssCompat(),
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
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    css: {
      lightningcss: {
        targets: LEGACY_CHROME_TARGETS,
      },
    },
    build: {
      target: 'chrome85',
      cssTarget: 'chrome80',
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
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
