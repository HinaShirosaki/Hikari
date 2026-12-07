import fs from 'node:fs';
import zlib from 'node:zlib';
import { analysisPoint } from './gel-pressure-assess.mjs';

export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ -1) >>> 0;
}
export function pngFromImage(image) {
  const chunk = (type, bytes) => {
    const name = Buffer.from(type), length = Buffer.alloc(4), crc = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length); crc.writeUInt32BE(crc32(Buffer.concat([name, bytes])));
    return Buffer.concat([length, name, bytes, crc]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(image.width); header.writeUInt32BE(image.height, 4); header[8] = 8;
  const pixels = Buffer.alloc((image.width + 1) * image.height);
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) pixels[y * (image.width + 1) + x + 1] = Math.round(Math.max(0, Math.min(1, image.gray[y * image.width + x])) * 255);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

export function writeOverlay(folder, truth, result, assessment) {
  const png = pngFromImage(result.image); fs.writeFileSync(`${folder}/processed.png`, png);
  const { width, height } = result.image, seg = result.overrides.laneSegmentation;
  const line = (x1, y1, x2, y2, color, dashed = false) => `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="${color}" stroke-width="1.5" ${dashed ? 'stroke-dasharray="4 3"' : ''}/>`;
  let marks = '';
  for (const x of [seg.gelLeft, ...seg.dividers, seg.gelRight]) marks += line(x, 0, x, height, '#29c9ff');
  const boundaries = [seg.gelLeft, ...seg.dividers, seg.gelRight];
  for (const marker of result.overrides.ladderBands) {
    const left = boundaries[result.ladderLane - 1], right = boundaries[result.ladderLane];
    marks += line(left, marker.pixelY, right, marker.pixelY, '#ffcb4a');
    marks += `<text x="${left + 2}" y="${marker.pixelY - 3}" fill="#ffcb4a" font-size="10">${marker.mw}</text>`;
  }
  for (const window of seg.laneBandWindows) {
    const correct = assessment.targetMatches.find(item => item.laneIndex === window.laneIndex)?.correct;
    for (const row of [window.bandTop, window.bandBottom]) marks += line(boundaries[window.laneIndex - 1], row, boundaries[window.laneIndex], row, correct ? '#35e68a' : '#ff5151');
  }
  for (const band of truth.bands.filter(band => band.kind === 'target')) {
    const points = band.support.map(point => analysisPoint(truth, result, point));
    const left = Math.min(...points.map(point => point.x)), right = Math.max(...points.map(point => point.x));
    for (const row of [Math.min(...points.map(point => point.y)), Math.max(...points.map(point => point.y))]) marks += line(left, row, right, row, '#ff71ff', true);
  }
  fs.writeFileSync(`${folder}/overlay.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><image width="${width}" height="${height}" href="data:image/png;base64,${png.toString('base64')}"/>${marks}</svg>`);
}

export function writeReport(output, report) {
  const electron = fs.existsSync(`${output}/electron-results.json`) ? JSON.parse(fs.readFileSync(`${output}/electron-results.json`, 'utf8')) : null;
  const percent = value => value === null || value === undefined ? '—' : `${(100 * value).toFixed(1)}%`;
  const rows = report.families.map(group => `<tr><td>${escapeHtml(group.family)}</td><td>${group.pass}</td><td>${group.review}</td><td>${group.fail}</td><td>${percent(group.targetPrecision)}</td><td>${percent(group.targetRecall)}</td></tr>`).join('');
  const failures = report.results.filter(result => result.assessment.status === 'fail').map(result => `<li><a href="#${result.id}">${escapeHtml(result.id)}</a>: ${escapeHtml(result.assessment.issues.join('; '))}</li>`).join('');
  const cards = report.results.map(result => {
    const m = result.assessment.metrics;
    return `<article id="${result.id}" class="case ${result.assessment.status}" data-status="${result.assessment.status}" data-family="${result.family}"><header><b>${escapeHtml(result.id)}</b><strong>${result.assessment.status.toUpperCase()}</strong></header>
      <p>${escapeHtml(result.description)} · ${result.elapsedMs.toFixed(0)} ms · expected ${result.expectation === 'abstain' ? 'abstention' : 'automatic detection'}</p><div class="images"><figure><img loading="lazy" src="cases/${result.id}/input.png" alt="Synthetic source ${result.id}"><figcaption>Input · ${result.width} × ${result.height}</figcaption></figure>
      <figure><img loading="lazy" src="cases/${result.id}/${result.error ? 'input.png' : 'overlay.svg'}" alt="Workflow result ${result.id}"><figcaption>${result.error ? 'Workflow declined or errored' : 'Detected result with truth overlay'}</figcaption></figure></div>
      <p>Lanes ${m.laneCount ?? '—'}/${m.expectedLanes ?? result.expectedLanes}; rotation error ${m.rotationErrorDegrees?.toFixed(2) ?? '—'}°; MW labels ${m.correctMarkers ?? 0}/${m.assignedMarkers ?? 0}; target precision ${percent(m.targetPrecision)}, recall ${percent(m.targetRecall)}.</p>
      <ul>${result.assessment.issues.map(issue => `<li>${escapeHtml(issue)}</li>`).join('')}</ul>
      <details><summary>Warnings and case data</summary><p>${escapeHtml((result.warnings || []).join(' '))}</p><a href="cases/${result.id}/truth.json">Ground truth</a> · <a href="cases/${result.id}/result.json">Result and assessment</a></details></article>`;
  }).join('\n');
  fs.writeFileSync(`${output}/report.html`, `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Gel pressure test · 100 synthetic images</title>
  <style>body{font:15px/1.5 system-ui;background:#f5f6f8;color:#182231;margin:0}main{max-width:1320px;margin:auto;padding:30px}h1{margin:0;font-size:30px}h2{font-size:20px}a{color:#234fb0}p{margin:8px 0}.summary{display:flex;gap:12px;flex-wrap:wrap;margin:20px 0}.metric{padding:16px 22px;background:white;border:1px solid #d7dce5;border-radius:12px;min-width:120px}.metric b{display:block;font-size:28px}.note{padding:16px;background:#fff8e9;border:1px solid #e2c780;border-radius:10px}table{border-collapse:collapse;background:white;width:100%;margin:16px 0}th,td{text-align:left;padding:9px 12px;border-bottom:1px solid #dce0e7}nav{position:sticky;top:0;background:#f5f6f8ed;padding:12px 0;display:flex;gap:12px;z-index:1}button,select{font:inherit;padding:7px 12px;border:1px solid #adb8ca;border-radius:7px;background:white}.cases{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}.case{background:white;border:1px solid #d7dce5;border-top:5px solid #167d51;border-radius:9px;padding:16px;overflow:hidden}.case.fail{border-top-color:#bf3737}.case.review{border-top-color:#b78014}header{display:flex;justify-content:space-between;gap:10px}strong{font-size:12px}figure{margin:0;min-width:0}.images{display:grid;grid-template-columns:1fr 1fr;gap:10px}.images img{width:100%;height:280px;object-fit:contain;background:#e8ebf0}figcaption{font-size:12px;color:#506077}li{color:#983333}.case[hidden]{display:none}footer{margin:25px 0;font-size:13px;color:#506077}@media(max-width:900px){.cases{grid-template-columns:1fr}}</style>
  <main><h1>Gel workflow pressure test</h1><p>100 seeded synthetic images · ${escapeHtml(report.createdAt)} · source hash ${report.sourceHash.slice(0, 16)}</p>
  <div class="summary"><div class="metric"><b>${report.summary.pass}/100</b>Strict truth passes</div><div class="metric"><b>${report.summary.review}</b>Need manual review</div><div class="metric"><b>${report.summary.fail}</b>Truth failures</div><div class="metric"><b>${report.summary.runtimeErrors}</b>Runtime errors</div><div class="metric"><b>${percent(report.summary.targetPrecision)}</b>Target precision</div><div class="metric"><b>${percent(report.summary.targetRecall)}</b>Target recall</div></div>
  <p class="note">A completed workflow is not a successful analysis. Strict pass requires orientation within 3°, exact lane count, ≥98% crop retention, ≥90% lane signal coverage, no incorrect MW labels, ≥60% ladder-marker recall, no false/poor target windows, and ≥80% target recall. Missing output counts as missed targets. Review means a warning/decline with no wrong MW or target assignment. Negative controls pass only when calibration and targets are withheld. Target truth uses known synthetic identity: MW proximity alone cannot establish antibody specificity. These are synthetic results, not experimental-image validation.</p>
  <p>Target recall excludes deliberate abstention controls. Target precision includes every placed window. Median ${report.summary.medianMs.toFixed(0)} ms/image; 95th percentile ${report.summary.p95Ms.toFixed(0)} ms/image. <a href="input-contact-sheet.png">View all 100 generated inputs</a>.</p>
  ${electron ? `<p class="note">Electron: ${electron.pass}/${electron.cases} cases agreed with the core workflow; ${electron.fail} parity failures; ${electron.rendererErrors.length} renderer errors. This tests PNG upload, decoding, automatic setup, save serialization, and undo. These parity counts do not imply analysis correctness. Storage writes use a stubbed bridge in a temporary profile. <a href="electron-results.json">Electron details</a>.</p>` : '<p>Electron batch results will appear after the UI test runs and the report is refreshed.</p>'}
  <h2>Scenario results</h2><table><thead><tr><th>Family (10 each)</th><th>Pass</th><th>Review</th><th>Fail</th><th>Target precision</th><th>Target recall</th></tr></thead><tbody>${rows}</tbody></table>
  ${failures ? `<h2>Failures requiring fixes</h2><ul>${failures}</ul>` : ''}
  <p>Overlay: cyan = lane boundaries; gold = MW markers; green = correct detected target window; red = incorrect/poorly bounded selection; dashed magenta = synthetic target extent. PNGs are quantized to 8 bits before the workflow. Ground truth and images come from an independent Python/Numpy generator. Timings include setup and derived quantification.</p>
  <nav><select id="status" aria-label="Filter by status"><option value="all">All results</option><option value="fail">Failures</option><option value="review">Manual review</option><option value="pass">Passes</option></select><select id="family" aria-label="Filter by scenario"><option value="all">All scenarios</option>${report.families.map(group => `<option>${group.family}</option>`).join('')}</select><span id="visible"></span></nav>
  <div class="cases">${cards}</div><footer><a href="results.json">Complete JSON report</a> · <a href="results.csv">CSV metrics</a> · <a href="manifest.json">Seeded generation manifest</a><p>Reproduce: python3 tests/qa/gel-pressure-generate.py --output artifacts/gel-pressure-test &amp;&amp; node tests/qa/gel-pressure-test.mjs</p></footer></main>
  <script>function filter(){let n=0;for(const el of document.querySelectorAll('.case')){el.hidden=!((statusFilter.value==='all'||el.dataset.status===statusFilter.value)&&(familyFilter.value==='all'||el.dataset.family===familyFilter.value));if(!el.hidden)n++}document.getElementById('visible').textContent=n+' cases'}const statusFilter=document.getElementById('status'),familyFilter=document.getElementById('family');statusFilter.onchange=familyFilter.onchange=filter;filter();</script></html>`);
}
