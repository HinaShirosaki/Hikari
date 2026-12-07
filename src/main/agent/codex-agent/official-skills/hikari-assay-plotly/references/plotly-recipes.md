# Hikari scratch-graph behavior

Hikari supplies fixed 700 × 500 dimensions when omitted, disables autosizing/responsiveness, and preserves dimensions during formatting updates. Opening rails changes the viewport rather than the figure size. Supply explicit dimensions when the user requests a different size.

In the active Assay rail, returned graph artifacts can replace the visible analysis chart. The renderer supplies Hikari figure defaults for unspecified styling, so the stored MCP figure may omit defaults visible on screen. Use native Assay style-model fields only with `assay_plot`; scratch figures use `plotly_graph` and its canonical figure properties.

Keep the returned graph artifact available to Hikari. A graph response does not itself save an assay or export an image file. Export-control configuration also does not create a file; confirm the actual render/export operation separately.

See [tool-reference.md](tool-reference.md) for trace replacement, layout merging, and Hikari normalization. See [inspection-and-errors.md](inspection-and-errors.md) for the inspector's limits and rendering verification.
