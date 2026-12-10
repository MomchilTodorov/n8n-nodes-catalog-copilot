# Shipping this

Five steps, in order. The first two are the ones that turn this from a folder on
a laptop into something a reviewer can click.

## 1. Push the repository

```bash
cd n8n-nodes-catalog-copilot
git init
git add .
git commit -m "feat: Catalog Copilot node for n8n"
git branch -M main
git remote add origin https://github.com/MomchilTodorov/n8n-nodes-catalog-copilot.git
git push -u origin main
```

Create the empty repo on GitHub first. `dist/` and `node_modules/` are ignored on
purpose: a reviewer should see source, not build output.

## 2. Publish to npm

The package name is what n8n installs by, so it has to exist on the registry:

```bash
npm view n8n-nodes-catalog-copilot version   # if this errors, the name is free
npm login
npm publish --access public
```

`prepublishOnly` runs `npm run build && npm test`, so a broken build cannot be
published. Bump the version (`npm version patch`) for every publish; npm rejects
a version that already exists.

## 3. Deploy the API change

The Python side gained `catalog_copilot/server.py`, a `tests/test_server.py`
suite, and a new start command. Commit and push it to the Catalog Copilot repo;
Render redeploys from `render.yaml`.

Check, in this order:

```bash
curl https://catalog-copilot.onrender.com/healthz          # {"status":"ok", ...}
curl "https://catalog-copilot.onrender.com/api/search?query=headphones&k=2"
open https://catalog-copilot.onrender.com                  # the Gradio demo is still at /
open https://catalog-copilot.onrender.com/docs             # the API contract
```

If `/` is blank, the mount order in `server.py` is the first suspect: routes are
registered before `app.mount("/", …)`, which is what keeps `/healthz` and
`/api/*` reachable. `tests/test_server.py` pins the JSON routes, not the mount,
so this is the one thing worth checking by hand.

## 4. Prove it inside n8n

Install the node (**Settings → Community Nodes → Install →**
`n8n-nodes-catalog-copilot`). Community nodes need a self-hosted instance or a
plan that permits them; `docker run -it --rm -p 5678:5678 n8nio/n8n` is the
ten-minute version.

Then:

1. Add credentials: base URL `https://catalog-copilot.onrender.com`, token blank.
2. **Import from file** → `examples/search-workflow.json`.
3. Execute. The first run may take a minute if the demo is asleep.
4. Screenshot with the input panel and the five output items visible.

If the demo returns 429, the per-visitor budget is spent. Wait an hour or run the
API locally and point the credential at `http://host.docker.internal:8000`.

## 5. Put it in the application

One paragraph, three links, no adjectives:

> I added a JSON API to Catalog Copilot and built an n8n community node on top of
> it — search, product lookup, comparison and categories, with results split into
> items so the rest of the workflow runs once per product. The node is TypeScript
> with a separately testable client; it ships with 15 unit tests and a
> `npm run check` that exercises a live server end to end, because unit tests can
> pass while the seam between two processes is broken.
>
> Node: https://github.com/MomchilTodorov/n8n-nodes-catalog-copilot
> API: https://catalog-copilot.onrender.com/docs
> Service: https://github.com/MomchilTodorov/catalog-copilot

That paragraph answers the three questions a reviewer actually has: what is it,
does it work, and what did you decide.
