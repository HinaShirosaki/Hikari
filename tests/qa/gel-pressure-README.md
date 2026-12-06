# Gel workflow pressure test

Generate exactly 100 independently seeded artificial gels and exercise automatic
orientation, cropping, lane detection, ladder selection/MW assignment, target
window placement, and the derived quantification report:

```sh
node tests/qa/gel-pressure-test.mjs --generate
```

The Python generator needs NumPy and Pillow. Production detection code is not
used to draw or rotate the synthetic images. PNGs and the float arrays fed to
the core runner contain the same quantized 8-bit pixels. A Node `ImageData`
container shim allows the real image preprocessing code to run; no detection,
preprocessing, or quantification algorithm is mocked.

The default output is `artifacts/gel-pressure-test/`. Open `report.html` for the
filterable report, or `input-contact-sheet.png` to see all 100 inputs. Each case
has its PNG, float pixels, independent ground truth, result, and detected overlay.
Machine-readable results are in `results.json` and `results.csv`; the JSON also
contains a fingerprint of the production analysis sources and run timings.

Ten seeds each cover clean controls; global rotation/quarter turns/inversion;
broken bands; nonspecific bands; lane shear and band tilt; smiling bands and
curved lanes; noise/background gradients/dust; weak/broad/saturated bands;
ladder omissions/artifacts/ambiguity/absence/wrong presets/blank controls; and
absent targets with nearby off-target bands and combined distortions.

To exercise the same 100 PNG files through the actual Electron controls:

```sh
node tests/qa/gel-pressure-electron.cjs
node tests/qa/gel-pressure-test.mjs --report-only
```

This second test uses a fresh workspace for each upload, runs Automatic setup,
serializes a saved record, checks agreement with the core result (within two
pixels for image/window coordinates), and checks full-image undo. Electron runs
in a temporary profile, with file/storage writes stubbed to avoid user data.
The report clearly separates UI/core agreement from truth accuracy. UI screenshots
and per-case data are under `electron/`, with totals in `electron-results.json`.

Use `--output /absolute/path` on either runner to choose another output folder.
`--report-only` rebuilds totals/HTML from saved results without rerunning analysis.
`--strict` makes the core runner exit nonzero for any failure or review outcome;
by default it completes the experiment and reports all results even when the
workflow does poorly. The Electron runner exits nonzero on parity/runtime errors.

## Scoring

Strict passing requires orientation error ≤3°, the exact lane count, ≥98% crop
retention of known band support, ≥90% lane coverage, no incorrect MW labels,
≥60% recovery of the visible ladder standards, no incorrect or poorly bounded
target selections, and ≥80% target recall per image. A target must be close to
the known center and have ≥0.5 vertical intersection-over-union with the known
10%-height extent. These tolerances are declared in the report. Target recall
excludes deliberate abstention controls, while target precision counts every
placed window. A missing result does not disappear from recall denominators.

Review outcomes require a workflow warning/decline and no wrong MW/target
assignment. They are incomplete automatic analyses, not successful detections.
Negative controls pass only if calibration and target windows are withheld.
The oracle is audited with exact geometry, a deliberately corrupted MW, a
displaced target, and a no-op result to catch a permissive scoring harness.

Synthetic target identity is known from the generator. A nearby band from a
different antigen therefore counts as a false selection even when its mass is
within the application's search tolerance. This specifically tests the limitation
that MW proximity cannot establish antibody specificity. These fixtures are a
reproducible stress set, not a representative estimate of experimental accuracy.
