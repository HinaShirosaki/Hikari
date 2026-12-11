import { cleanProteinSequence } from '../calculations/sequence.js';

export function sanitizeProteinAssemblySequence(raw, allowStop = true) {
  const cleaned = cleanProteinSequence(raw, allowStop);
  if (!allowStop) {
    return cleaned;
  }
  return cleaned.replace(/\*{2,}/g, '*');
}

export {
  PROTEIN_ASSEMBLY_PART_TYPES,
  PROTEIN_ASSEMBLY_TAGS,
  PROTEIN_ASSEMBLY_LINKERS,
  PROTEIN_ASSEMBLY_SELF_CLEAVING,
  PROTEIN_ASSEMBLY_CLEAVAGE_SITES,
  PROTEIN_ASSEMBLY_LIBRARY
} from './assembly-library/part-catalog.js';
