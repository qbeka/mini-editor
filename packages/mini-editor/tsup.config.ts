import { copyFileSync } from 'node:fs'
import { defineConfig } from 'tsup'

const browserExternal = ['react', 'react-dom', 'three', /^three\//, '@react-three/fiber', '@qbeka/mini-editor']

export default defineConfig([
  // Browser runtime: production stub, dev runtime, native runtime, hooks, overlay, r3f
  {
    entry: {
      index: 'src/index.ts',
      dev: 'src/dev.ts',
      native: 'src/native.ts',
      react: 'src/react.ts',
      r3f: 'src/r3f.tsx',
      'r3f-prod': 'src/r3f-prod.ts',
      overlay: 'src/overlay/index.tsx',
      panel: 'src/panel.ts',
    },
    format: ['esm'],
    platform: 'browser',
    target: 'es2020',
    splitting: true,
    dts: true,
    external: browserExternal,
    noExternal: ['preact'],
    treeshake: true,
    esbuildOptions(o) {
      o.jsx = 'automatic'
      o.jsxImportSource = 'preact'
    },
  },
  // Single-file production stub for plain pages
  {
    entry: { standalone: 'src/standalone.ts' },
    format: ['esm'],
    platform: 'browser',
    target: 'es2020',
    splitting: false,
    minify: true,
    dts: false,
  },
  // One file for the script tag and bookmarklet: store, overlay and Preact, no imports
  {
    entry: { pick: 'src/pick-standalone.ts' },
    format: ['iife'],
    platform: 'browser',
    target: 'es2020',
    minify: true,
    dts: false,
    noExternal: [/.*/],
    outExtension: () => ({ js: '.js' }),
    // jsDelivr serves the script tag from the repo
    onSuccess: async () => copyFileSync('dist/pick.js', '../../cdn/pick.js'),
    esbuildOptions(o) {
      o.jsx = 'automatic'
      o.jsxImportSource = 'preact'
    },
  },
  // Node: plugins, server, CLI
  {
    entry: { vite: 'src/vite.ts', server: 'src/server/index.ts', cli: 'src/cli/index.ts', sidecar: 'src/server/sidecar.ts' },
    format: ['esm'],
    platform: 'node',
    target: 'node18',
    splitting: true,
    dts: { entry: { vite: 'src/vite.ts', server: 'src/server/index.ts' } },
    external: ['vite', '@babel/parser', 'magic-string', 'ws'],
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  },
  {
    entry: { next: 'src/next.ts', 'next-loader': 'src/next-loader.ts', metro: 'src/metro.ts', 'metro-transformer': 'src/metro-transformer.ts' },
    format: ['cjs'],
    platform: 'node',
    target: 'node18',
    dts: { entry: { next: 'src/next.ts', metro: 'src/metro.ts' } },
    outExtension: () => ({ js: '.cjs', dts: '.d.ts' }),
    external: ['@babel/parser', 'magic-string', 'ws', './next-loader.cjs', './metro-transformer.cjs', 'mini-editor/package.json'],
  },
])
