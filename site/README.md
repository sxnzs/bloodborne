# Bloodborne Site

Static project website for Bloodborne (`sxnzs/bloodborne`). It needs no build step. The design follows [blood-lang.org](https://blood-lang.org/), with Lantern Hunter artwork and credits to [Pi](https://pi.dev) and [Blood](https://blood-lang.org/).

## Preview locally

```sh
python3 -m http.server 4173 --directory site
```

Open `http://127.0.0.1:4173` in a browser.

## Deploy on Cloudflare Pages

The `site/` folder is self-contained. It holds the HTML, CSS, vanilla JavaScript, PNG assets in `site/assets/`, and `_headers` for security and caching headers.

In the Cloudflare Dashboard, open **Workers & Pages** -> **Create** -> **Pages** -> **Connect to Git** -> `sxnzs/bloodborne`:

- **Production branch:** `main`
- **Build command:** *(leave empty)*
- **Build output directory:** `site`
