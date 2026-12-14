# me

Personal site for [inewsk.me](https://inewsk.me).

Static React Router SPA (`ssr: false`) styled with Tailwind CSS and shadcn.

## Commands

```bash
bun install
bun run dev        # Start the dev server
bun run typecheck  # Run React Router typegen and tsc
bun run build      # Output static assets to build/client
```

## Deployment

Cloudflare Pages deploys `build/client` from `main` through its native GitHub integration (`my-portfolio` / [inewsk.me](https://inewsk.me)), using `public/_redirects` for SPA fallback.

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs `typecheck` and `build` on pushes and pull requests to `main`.
