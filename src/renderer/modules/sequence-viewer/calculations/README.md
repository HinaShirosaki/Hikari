# Sequence Calculations

This folder owns renderer-side sequence calculations used by Sequence Viewer and the Toolbox sequence screens (`tool-box/translation-tool.js`, `oligo-tool.js`, `peptide-tool.js`, `extinction-tool.js`).

- `sequence.js`: normalization, complements, translation, codon usage, and reverse translation.
- `oligo.js`: oligo molecular weight, extinction coefficient, and melting temperature.
- `protein.js`: peptide mass, composition, and related protein properties.
- `sequence-tables/`: lookup tables shared by the cores.

Toolbox files import this package to present calculators, but calculation logic should not be added back under `modules/tool-box/`.
