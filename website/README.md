# Muraqib documentation website

A static React + Vite + TypeScript + Tailwind site that documents `@muraqib/core`. It is separate from the
CLI: it has its own `package.json`, is not part of the npm package, and changes nothing in `src/`.

```bash
cd website
npm ci
npm run dev        # http://localhost:5173
npm run build      # type-check, then build to website/dist
```

## Content rules

- Pages are listed in `src/content/pages.tsx` (sidebar, outline, search and previous/next are derived from it); the
  guide and reference pages are in `guide-pages.tsx` and `reference-pages.tsx`. Product facts live in
  `src/content/product.ts`; each one names the file it was checked against.
- Search finds titles and a section's `keywords`: add option and file names there.
- Routing uses plain `#page-id` hashes, so the build works on any static host without rewrites.
- Terminal output is never written by hand. `src/content/real-output.ts` is generated from real runs on
  `examples/demo-app` by `scripts/capture-output.mjs` (see the header of that script for the exact commands).
  `src/content/real-examples.ts` holds the short examples of the guide pages and the options of `muraqib --help`,
  written by `scripts/capture-examples.mjs` from the published package. Run both after a release. An option that is
  in `--help` but in no table fails the build.
- The site describes the latest **published** release. Behaviour that is only on `main` is left out or marked.
- The root `.gitignore` ignores `*.js`: keep source and config files as `.ts`, `.tsx` or `.mjs`.
