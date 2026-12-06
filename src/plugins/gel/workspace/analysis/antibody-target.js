// Accept an experimentally expected mass in antibody notes before consulting
// sequence masses. Never interpret an antibody catalog number as a mass.
export function molecularWeightFromInfo(info) {
  const matches = [...String(info || '').matchAll(/\b(\d+(?:\.\d+)?)\s*(kDa|Da)\b/gi)];
  if (matches.length !== 1 || /\d\s*[-–]\s*\d/.test(info)) return null;
  const value = Number(matches[0][1]) / (matches[0][2].toLowerCase() === 'da' ? 1000 : 1);
  return value > 0 ? value : null;
}

export async function lookupTargetProteins(info, taxon, { fetchImpl = globalThis.fetch, signal } = {}) {
  const text = String(info || '').trim();
  const accession = text.match(/\b(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})\b/i)?.[0]?.toUpperCase();
  if (!accession && !/^\d+$/.test(String(taxon || ''))) throw new Error('Choose the sample species for target lookup, or enter an expected MW.');
  const target = text.replace(/^anti[-\s]+/i, '').replace(/\b(?:antibody|polyclonal|monoclonal)\b/gi, '').trim().slice(0, 180);
  if (!target) throw new Error('Enter a protein target or UniProt accession.');
  const literal = target.replace(/[\\"]/g, ' ').trim();
  const query = accession ? `accession:${accession}`
    : `(gene_exact:"${literal}" OR protein_name:"${literal}") AND organism_id:${taxon} AND reviewed:true`;
  const params = new URLSearchParams({ query, format: 'json', size: '6', fields: 'accession,protein_name,gene_names,organism_name,mass' });
  const response = await fetchImpl(`https://rest.uniprot.org/uniprotkb/search?${params}`, { signal, credentials: 'omit' });
  if (!response.ok) throw new Error('Protein lookup is unavailable. Enter an expected MW to continue.');
  const data = await response.json();
  return (data.results || []).filter(row => row.sequence?.molWeight > 0).map(row => ({
    accession: row.primaryAccession,
    name: row.proteinDescription?.recommendedName?.fullName?.value || row.primaryAccession,
    organism: row.organism?.scientificName || '',
    mw: row.sequence.molWeight / 1000,
    url: `https://www.uniprot.org/uniprotkb/${encodeURIComponent(row.primaryAccession)}/entry`
  }));
}
