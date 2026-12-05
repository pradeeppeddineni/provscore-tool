# Demo page (Hugging Face static Space)

`index.html` is the demo page. It loads `provscore.js`, the browser build of the Node.js package, and fetches PR
data from GitHub's public API in the visitor's browser. No token is used and nothing is sent to a server of ours.

Build it and try it locally:

```bash
cd npm && npm ci && npm run data && node scripts/bundle-browser.mjs ../demo/provscore.js && cd ../demo
python -m http.server 8000   # then open http://127.0.0.1:8000
```

The three example links on the page load saved results from `examples.json`, so they need no GitHub request. The file
holds only the result the page shows (score, band, signal values and points, thresholds, held-out error rates, model
version). If the model changes, the page ignores it, and you can rebuild it with `python demo/make_examples.py` after
`pip install .` from the repository root.

To deploy, upload `index.html`, `provscore.js`, `examples.json`, and `SPACE_README.md` (renamed to `README.md`) to a static Space.
