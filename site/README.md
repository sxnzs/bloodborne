# Bloodborne Site

Static zero-build website for Bloodborne (`sxnzs/bloodborne`), designed in the dark ink-press broadsheet style of [blood-lang.org](https://blood-lang.org/) with Lantern Hunter artwork and credits to [Pi](https://pi.dev) and [Blood](https://blood-lang.org/).

## Preview locally

```sh
python3 -m http.server 4173 --directory site
```

Open `http://127.0.0.1:4173`.

## Deploy on Cloudflare Pages

The `site/` folder is completely self-contained (HTML, CSS, vanilla JS, local PNGs in `site/assets/`, and `_headers` for security/caching).

In Cloudflare Dashboard -> **Workers & Pages** -> **Create** -> **Pages** -> **Connect to Git** -> `sxnzs/bloodborne`:

- **Production branch:** `blood`
- **Build command:** *(leave empty)*
- **Build output directory:** `site`
