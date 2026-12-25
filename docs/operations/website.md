---
title: Website link preview
type: operation
created: 2026-12-25
updated: 2026-12-25
sources:
  - code: website/index.html
  - code: website/public/og.png
  - code: .github/workflows/pages.yml
verified_at: 9558e9b
---

# Website link preview

The Open Graph tags in `website/index.html` give shared links a title, text and image.
The image is `website/public/og.png` (1200x627), which Vite copies to the site root.
The site is deployed by `.github/workflows/pages.yml` on pushes to `main` that touch `website/`.

> ⚠️ `og:url` and `og:image` are absolute, hardcoded URLs: link crawlers need them that way,
> and the build's `--base` does not rewrite them. Change them if the site moves.
