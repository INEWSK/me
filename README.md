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

Cloudflare Pages builds and deploys `build/client` from `main` to [inewsk.me](https://inewsk.me) through its GitHub integration.

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs `typecheck` and `build` on pushes and pull requests to `main`.
