import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
  },
  build: {
    // Per-page lazy chunks plus vendor splits keep individual bundles small.
    // Bumped from the default 500 kB to silence noise on the antd/refine
    // vendor chunks which are unavoidably ~600-800 kB.
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        // Keep the React runtime (react, react-dom, scheduler, jsx-runtime) in
        // ONE dedicated leaf chunk. Two constraints, learned the hard way:
        //   1. They must stay together in a single chunk — splitting react
        //      from react-dom triggers a React 19 dual-package hazard where
        //      react-dom can't see the same React instance (`React.Activity`
        //      becomes undefined).
        //   2. They must be their OWN chunk, not folded into the entry chunk.
        //      If React lives in the entry chunk, the vendor chunks the entry
        //      statically imports (vendor-rc, vendor-antd, ...) evaluate and
        //      call `React.forwardRef` before the entry has initialised React
        //      → `can't access property "forwardRef" of undefined`.
        // As a standalone leaf chunk it has no cross-chunk imports, so it
        // evaluates first and every consumer sees a ready React.
        manualChunks(id) {
          // Rollup's shared CommonJS interop helpers are pulled into the React
          // chunk too. Otherwise Rollup parks them in vendor-antd, vendor-react
          // imports them back, and that single edge makes vendor-react a
          // non-leaf — letting consumers (e.g. recharts) evaluate before
          // React's exports are initialised.
          if (id.includes('commonjsHelpers') || id.includes('commonjs-dynamic-modules')) return 'vendor-react';
          if (!id.includes('node_modules')) return undefined;
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'vendor-react';
          // Tiny React-coupled CJS shims (use-sync-external-store, react-is,
          // prop-types, object-assign) lazily `require('react')` and build
          // their exports object via Rollup's CJS wrapper. If they land in a
          // separate vendor chunk, that wrapper can be invoked cross-chunk
          // before its own module body has initialised the exports object
          // (`Cannot set properties of undefined (setting 'useSyncExternalStore')`).
          // Co-locating them in the React leaf chunk guarantees they're fully
          // initialised before any consumer runs.
          if (/node_modules\/(use-sync-external-store|react-is|prop-types|object-assign|hoist-non-react-statics|use-isomorphic-layout-effect)\//.test(id)) return 'vendor-react';
          if (id.includes('@refinedev')) return 'vendor-refine';
          // The AntD ecosystem — antd, the rc-*/@rc-component primitives, and
          // @ant-design/icons — is a mutually-circular cluster (antd↔rc,
          // antd↔icons, icons→rc→antd). Splitting it across chunks puts those
          // cycles across ES-module boundaries, so a `const` exported from one
          // chunk gets read by another mid-evaluation, before it's initialised
          // (`Cannot access 'X' before initialization`). Keeping the whole
          // cluster in ONE chunk keeps the cross-chunk graph a clean DAG
          // (refine → antd → react, charts → antd → react).
          if (
            id.includes('antd') ||
            id.includes('@ant-design') ||
            id.includes('rc-') ||
            id.includes('@rc-component')
          ) return 'vendor-antd';
          if (id.includes('recharts') || id.includes('d3-') || id.includes('victory')) return 'vendor-charts';
          if (id.includes('leaflet')) return 'vendor-maps';
          return undefined;
        },
      },
    },
  },
});
