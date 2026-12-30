# Manuscript

A minimal manuscript reader whose words reveal as the reader scrolls.

## Scripts

- `bun run dev` starts Next.js with Turbopack.
- `bun run build` creates the production Next build.
- `bun run start` serves the production build locally.
- `bun run lint` checks the active Next source.
- `bun run typecheck` checks the TypeScript source without emitting files.
- `bun test` runs the Goodreads parser and route regression tests.

## Currently reading

The footer reads Goodreads' custom currently-reading bookshelf widget and falls back to the public profile or shelf. The former RSS endpoint was [retired in October 2026](https://www.goodreads.com/blog/show/20-more-rss-feeds). The server parses the widget HTML without executing its JavaScript. Reading progress is optional and matched to the exact Goodreads book or review ID. Successful responses are cached for five minutes; the footer displays Dune by Frank Herbert if Goodreads is unavailable.

If the default widget URL doesn't return your shelf, open [Goodreads account widgets](https://www.goodreads.com/user/edit?tab=widgets), choose your currently-reading shelf in Custom Widget, and copy the generated script `src` URL. Set `GOODREADS_WIDGET_URL` to that URL in `.env.local` and your deployment environment. Restart the dev server after changing environment variables.
