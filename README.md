[austin-totty.com](https://austin-totty.com)

## Atlas of Misconceptions

`public/atlas/` is the static site snapshot served at `/atlas/`. It comes from the separate `misconcepts` checkout (initially commit `bbfb903`). To update it from a new committed version, run this from the website checkout:

```sh
git -C ../misconcepts archive <commit> index.html app.js atlas.js styles.css atlas.css data/graph.json vendor/d3.min.js vendor/d3-LICENSE \
  | tar -x -C public/atlas
```

Keep `<base href="/atlas/">` in the copied `index.html` so the assets resolve with or without a trailing slash, then run `pnpm run build`. The site build needs neither the Atlas checkout nor a running Atlas server.
