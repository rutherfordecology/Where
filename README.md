# Where?

Farm maps for printing. Property boundaries over aerial photos, with paddock lines and labels you draw and edit, exported to PDF or PNG at the full detail of the imagery.

A static page: open `index.html`, or serve the folder (GitHub Pages). Nothing is sent anywhere except the tile and boundary requests to LINZ and Esri.

## Keys

- **LINZ Basemaps key**: aerial photos. Without it the photos come from Esri.
- **LINZ Data Service key**: property boundaries (NZ Primary Parcels).

Both are free from LINZ. They're pasted into the page and kept in that browser's storage. They're never in this repo or in a saved project.

## Cache folder

Where? can share inferrd.'s cache folder (Chrome or Edge). It reads and writes the same file format under the same keys (see `cache.js`), so tiles kept by one app are used by the other. The folder is chosen once in each app, because browsers keep folder access per site.

## Files

- `index.html`: the page
- `style.css`: the styles
- `cache.js`: the cache folder, shared with inferrd.
- `app.js`: map, page and print area, layers, drawing, title box, export, save/load

Bump `VERSION` in `app.js` and the `?v=` on the page's own files in `index.html` together, and add a `CHANGELOG.md` entry, with every change.

Data: LINZ Basemaps and NZ Primary Parcels (CC BY 4.0); Esri World Imagery.
