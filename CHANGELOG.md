# Changelog

## v0.1.4 — 2026-12-12

- The title box can be made smaller on big sheets. Its smallest size was 12% of the page's width (48 mm on A2, 64 mm on A1); it is now 30 mm wide on paper, whatever the sheet.

## v0.1.3 — 2026-12-12

- Fixed: big PDFs (A2 and A1 at full detail) came out all black. One image of the whole page was more memory than the browser would give, and it failed without saying so. The PDF is now drawn in strips, each its own image on the page, so it keeps full detail at any size.
- A PNG is still one image, so it is held to about 90 megapixels; the print information says when a PNG would come out at a lower dpi than the PDF.
- If the browser runs out of memory for an image, the export now says so instead of saving a blank file.

## v0.1.2 — 2026-12-09

- Legend: no box behind each line sample. A thin dark edge, as on the map, keeps pale lines visible on the white title box.

## v0.1.1 — 2026-12-09

- Line colours come in three ranges, picked above the swatches: Native birds (the default; kererū, hihi, kākā, kākāriki, takahē, tūī, kea), Whenua (earth tones) and Bright (the old high-contrast set). Hover over a swatch for its name.
- Toned-down defaults: new lines kererū-breast white, property boundaries hihi gold, added layers from the birds range.
- The page's green is howtall's (#0a3f26).

## v0.1.0 — 2026-12-09

First version.

- Layout as in occurd. and inferrd.: inputs and outputs on the left, layers on the right of the map.
- Page first: A5 to A1, portrait or landscape, or a custom size in mm. Margins: none (print shop, trimmed), 8 mm (home or office printer) or 15 mm (framing). A print area of the page's shape is on the map from the start, with the outside shaded. Drag its handle to move it and its corners to resize it; it keeps the page's shape. Fit it to the view or to a boundary. The first boundary added sets it, unless it has been placed by hand.
- Inputs: KML, KMZ, GeoJSON and GPX files (inferrd.'s area exports included), each a layer with its own colour, eye and opacity.
- Property boundaries: LINZ NZ Primary Parcels (layer 50772) from the LINZ Data Service, for the print area or one input.
- Aerial photos: LINZ Basemaps (with a key) or Esri World Imagery, with an opacity slider.
- Paddock lines: straight-sided lines in a choice of colours, widths, solid/dashed/dotted and opacity. They snap to boundaries and to each other. Click one to restyle it or to move, add and remove corners. Lengths are totalled by style, and each style can be named for the legend.
- Labels: click to place, drag to move, double-click to edit; four sizes.
- Title box: title, subtitle, legend, scale bar, north arrow, scale and date, and data credits. Drag it to move it and drag its corner to resize it on the map; it prints where it sits.
- Export: one PDF page at the paper size, marked to print at actual size (or PNG). Full detail uses the finest zoom of the LINZ photo set shown at that spot (its resolution read from the set's title, its outline checked). It stops at 600 dpi and at the largest page a browser can safely make (180 Mpx). Or 300/200/150 dpi. Progress shows the time left.
- Cache folder shared with inferrd.: the same folder and file format, so aerial tiles either app has downloaded are read from it, and Where?'s downloads (tiles, boundaries) are kept in it. Chrome or Edge.
- The map saves itself in the browser. Projects save and open as `.where.json` files. Lines export as GeoJSON or KML.
- LINZ keys are kept in the browser only, never in the page or in project files.
