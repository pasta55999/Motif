# motif

motif turns a camera photo or screenshot into real creator-video recommendations for places with a similar visual mood.

## Architecture

Gemini analyzes the image, then Oriane receives it through `/rest/assets` and searches `/rest/contents/search` using `visualSimilarity`. Search narrows by country, then falls back to city-caption matches and global visual similarity. Gemini performs grounded enrichment of returned creator metadata. Convex ranks discoveries using the viewer's taste profile and caches Oriane searches for six hours.

## Setup

```sh
npm i
CONVEX_AGENT_MODE=anonymous npx convex dev
npx convex env set ORIANE_API_KEY …
npx convex env set LLM_API_KEY …
npm run dev
```

`LLM_API_KEY` is a Gemini API key. Keep both API keys in Convex environment variables, not in client code.

## Production deployment

Deploy the Convex backend to the production deployment with its deploy key, then set the provider keys on that deployment:

```sh
export CONVEX_DEPLOY_KEY="<production deployment key>"
npx convex deploy
npx convex env set ORIANE_API_KEY "<Oriane API key>"
npx convex env set LLM_API_KEY "<Gemini API key>"
unset CONVEX_DEPLOY_KEY
```

Set `VITE_CONVEX_URL` to the production deployment's `https://<deployment>.convex.cloud` URL. For GitHub Pages, build the `/Motif/` subpath bundle and publish the contents of `dist/` to the `gh-pages` branch:

```sh
VITE_CONVEX_URL="https://<deployment>.convex.cloud" npm run build:pages
```

The Pages build creates `404.html` for SPA route fallback and `.nojekyll` for GitHub Pages.

## Installable PWA

On Android, open motif in Chrome and choose **Install app** (or **Add to Home screen**). Once installed, Android can share an image to motif from another app; links alone are not resolved and require a screenshot instead. On iPhone, use Safari's **Share → Add to Home Screen**; iOS does not support motif's share target.

Real phones need to open motif over HTTPS for installation and service-worker features. Nearby saved places are checked when motif is open; background location alerts are not available on the web.

## Limitations

- iPhone share-to-motif and background location alerts are not available on the web.
- Travel time is a straight-line distance converted to an approximate estimate at ~30 km/h.
- Prices are shown only when a creator states them.
- Some Instagram and TikTok embeds may refuse iframing.
