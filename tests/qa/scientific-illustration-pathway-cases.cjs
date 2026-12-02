// Simplified textbook pathway, verified against Reactome's Signaling by EGFR
// (R-HSA-177929) and EGFR downregulation (R-HSA-182971). This is a hybrid
// composition stress test, not a quantitative or exhaustive pathway model.
module.exports = [{
  id: 'complex-4k-flat-egfr', title: 'EGF signaling and receptor trafficking — flat 4K',
  percent: 50, complexity: 'detailed', width: 3840, height: 2160, timeoutMs: 1800000,
  expected: 'hybrid', minRasters: 4, minVectors: 30, minTexts: 30, minArrows: 18,
  flatSvg: true, everyGenerationStyle: true, stylePattern: '\\bflat\\b',
  style: { preset: 'flat', prompt: 'Strict flat scientific illustration: solid uniform color fills, clean dark outlines, no gradients, highlights, shadows, texture or 3D lighting. Coordinated teal, blue, violet and warm gold. White canvas; generated components on transparent backgrounds. Match the SVG components.' },
  labels: ['EGF', 'EGFR', 'Plasma membrane', 'GRB2', 'SOS', 'RAS', 'RAF', 'MEK', 'ERK', 'GAB1', 'PI3K', 'PIP2', 'PIP3', 'AKT', 'CBL', 'Early endosome', 'Recycling', 'Lysosome', 'Nucleus'],
  prompt: `Create a complex 3840 × 2160 educational pathway titled "EGF signaling and receptor trafficking". Follow the saved Flat style throughout. Combine many SVG components, actual image_gen artwork, arrows, inhibition symbols and independent editable text. This is a simplified qualitative overview, not measured data.

Across the top, show EGF binding a membrane-spanning EGFR dimer, with cytoplasmic phosphorylation marks. Under this shared receptor, arrange three spacious branches:
A. MAPK: GRB2/SOS → RAS (GDP → GTP) → RAF → MEK → ERK, then a nucleus and "Gene expression".
B. PI3K–AKT: GAB1 recruits PI3K; PI3K converts PIP2 → PIP3 at the inner membrane. PIP3-dependent recruitment/activation leads to AKT → "Survival and growth". Label the activation step as simplified; PIP3 is not an AKT kinase. PTEN reverses PIP3 → PIP2; show the reverse reaction and negative regulation distinctly. Keep lipid reactions beside the membrane.
C. Trafficking: CBL-associated ubiquitination → receptor internalization → Early endosome. Branch to Recycling back to Plasma membrane and to Lysosome → degradation → reduced signaling.

Generate FOUR separate flat, text-free components with image_gen: an irregular EGF protein ligand, a cutaway nucleus, an early endosome and a lysosome. Each is its own movable raster layer, never a labeled figure or sprite sheet. Use solid fills, clean outlines and irregular internal contours; no gradients, shadows, highlights, texture or 3D lighting. Use SVG for membrane, exact receptor geometry, kinase/adaptor nodes, lipids, phosphate/ubiquitin symbols, branch frames and all reaction arrows, inhibition marks and thin label leaders.

Use teal, blue, violet and gold on white with consistent strokes and ample whitespace. Make titles, A/B/C headings, molecule names, process labels and compartment labels separate text, around 40–48 units with larger headings. Add a small editable legend for activation, inhibition and trafficking. Route arrows around text, with precise endpoints and unambiguous directions. Render, inspect every label and connection, repair collisions or scientific errors, and submit final inspection.`
}, {
  id: 'complex-egfr-artwork-first', title: 'EGFR signaling and receptor fate',
  percent: 50, complexity: 'detailed', width: 3840, height: 2160, timeoutMs: 1800000,
  expected: 'hybrid', minVectors: 15, minArrows: 12,
  style: { preset: 'scientific', prompt: 'Textbook scientific illustration with recognizable organic forms, restrained shading, crisp boundaries and a coordinated teal, blue, violet and amber palette. White canvas.' },
  labels: ['EGF', 'EGFR', 'GRB2', 'SOS', 'RAS', 'RAF', 'MEK', 'ERK', 'GAB1', 'PI3K', 'PIP2', 'PIP3', 'AKT', 'PTEN', 'CBL', 'Early endosome', 'Recycling', 'Lysosome'],
  prompt: `Create a detailed 3840 × 2160 textbook figure titled "EGFR signaling and receptor fate". Explain how one activated receptor coordinates two signaling branches and is then recycled or degraded. Make the branches read as one connected biological system, with extracellular space above a plasma membrane and cytoplasm below. This is a qualitative overview, not measured data.

At the top show EGF bound to a membrane-spanning EGFR dimer, with extracellular binding domains, transmembrane segments and phosphorylated cytoplasmic tails. Put the ligand and receptor in the correct compartments.

Left branch, MAPK: connect the receptor to GRB2/SOS, then membrane-associated RAS switching from GDP to GTP, then RAF → MEK → ERK. Show activated ERK reaching a cutaway nucleus, ending at "Gene expression". Distinguish signaling arrows from physical movement.

Middle branch, PI3K–AKT: show GAB1-associated PI3K converting PIP2 to PIP3 at the inner membrane. From PIP3 show membrane recruitment and a clearly marked simplified activation step leading to AKT and "Survival and growth". Do not portray PIP3 as a kinase. Show PTEN converting PIP3 back to PIP2 with the reverse reaction distinct from the forward one.

Right branch, receptor fate: show CBL-associated ubiquitination, a membrane invagination containing receptor, a released vesicle, and an Early endosome. Split its route into Recycling back to the plasma membrane and Lysosome-mediated degradation, ending at "Reduced receptor signaling". Keep receptors embedded in vesicle membranes with consistent orientation; show recognizable organelles and the membrane shape changes.

Use enough space for all three branches and their connections. Keep repeated receptor and vesicle appearances consistent. Use the saved renderer and style settings, and reuse suitable components. Keep components independently editable. Add short molecule names, branch headings and a compact legend for signaling versus trafficking. Avoid paragraph panels; let the depicted structures, reactions and transport carry the explanation. Check arrow endpoints, pathway direction, membrane topology, label collisions and missing steps in the final render.`
}, {
  id: 'multicell-immune-response', title: 'An antiviral response across different cell types',
  percent: 50, complexity: 'detailed', width: 3840, height: 2160, timeoutMs: 1800000,
  expected: 'hybrid', minArrows: 6,
  style: { preset: 'scientific', prompt: 'Illustrated cell biology with large recognizable cell silhouettes, crisp membranes, visible nuclei and restrained organic shading. Coordinated teal, blue, violet and amber. White background; match SVG and generated components.' },
  labels: ['Epithelial', 'Macrophage', 'Dendritic', 'CD4', 'CD8', 'B cell', 'Plasma cell', 'MHC I', 'MHC II', 'Antibodies'],
  prompt: `Create a 3840 × 2160 illustrated scene titled "An antiviral response across different cell types". Make cells and physical interactions dominate. Arrange three connected regions: infected tissue at left, draining lymph node in the middle, and effector actions at right. Use generous spacing and short cell labels.

Show seven cell types with meaningful morphology: polygonal epithelial cells in a joined sheet; a large irregular macrophage extending pseudopods around debris; a stellate dendritic cell with long branching processes; small rounded CD4 helper T and B lymphocytes with prominent nuclei; an activated CD8 cytotoxic T cell with granules polarized toward its target; and an oval plasma cell with an eccentric nucleus and visible rough ER. T and B cells are morphologically similar: distinguish them by surface symbols, color and interactions, not invented unique anatomy.

In the tissue, show a few extracellular viral particles and one infected epithelial cell. Depict macrophage engulfment and dendritic antigen capture. A migration route carries the dendritic cell to the lymph node; reuse its appearance there.

In the lymph node, show dendritic contact with CD4 and CD8 cells at separate interfaces. Use small editable peptide–MHC II/TCR and peptide–MHC I/TCR symbols at the appropriate contacts, with costimulation indicated simply. Mark CD8 priming as simplified. Show a B cell binding matching antigen, then receiving helper-T-cell contact, followed by differentiation into the plasma cell. Do not draw a T cell turning into a B cell.

At the right, show the plasma cell releasing separate Y-shaped antibodies that bind extracellular virus. Show an effector CD8 cell contacting an infected epithelial target through peptide–MHC I recognition, directing a few granules into the synapse and triggering apoptotic blebbing. Antibodies act outside cells; depict killing by the cytotoxic cell separately.

Keep each cell independently movable, reuse compatible artwork, and follow saved renderer/style settings. Use SVG for precise contact symbols and connectors, with labels outside artwork. Distinguish migration, differentiation and signaling arrows. Render and inspect cell shapes, cell contacts, arrow endpoints and label clearance before finishing.`
}];
