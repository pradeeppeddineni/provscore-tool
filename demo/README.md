# Demo page (Hugging Face static Space)

`index.html` is the demo page. It loads `provscore.js`, the browser build of the Node.js package, and fetches PR
data from GitHub's public API in the visitor's browser. No token is used and nothing is sent to a server of ours.

Build it and try it locally:

```bash
cd npm && npm ci && npm run data && node scripts/bundle-browser.mjs ../demo/provscore.js && cd ../demo
python -m http.server 8000   # then open http://127.0.0.1:8000
```

To deploy, upload `index.html`, `provscore.js`, and `SPACE_README.md` (renamed to `README.md`) to a static Space.
