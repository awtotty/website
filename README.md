[austin-totty.com](https://austin-totty.com)

## Atlas of Misconceptions

The Atlas at `/atlas/` comes from the separate `misconcepts` checkout (initially commit `bbfb903`). Astro renders the copied `src/atlas/index.html` at that route in both dev and production. Its static assets live in `public/atlas/`. To update from a new committed version, run this from the website checkout:

```sh
git -C ../misconcepts archive <commit> app.js atlas.js styles.css atlas.css favicon.svg favicon.png data/graph.json vendor/d3.min.js vendor/d3-LICENSE \
  | tar -x -C public/atlas
git -C ../misconcepts show <commit>:index.html > src/atlas/index.html
```

Keep `<base href="/atlas/">` in `src/atlas/index.html` so the assets resolve with or without a trailing slash, then run `pnpm run build`. The site build needs neither the Atlas checkout nor a running Atlas server.
