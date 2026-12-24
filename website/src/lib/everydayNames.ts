// Taxon id -> names people type that no row of the taxon leads with, so search
// put a pest, a virus or a namesake first: "rice" was the rice moth, "corn" the
// corn crake. Only for what the ranking rule in searchScoring.ts gets wrong;
// it finds banana, oak and sweet potato without help (measured over
// 233 queries, 2026-12-24).
export const EVERYDAY_NAMES: Record<number, string[]> = {
  // plants
  39947: ['rice'],
  4565: ['wheat'],
  4577: ['corn'],
  4113: ['potato'],
  112509: ['barley'],
  3635: ['cotton'],
  29760: ['grape'],
  4097: ['tobacco'],
  4072: ['pepper'],
  3885: ['bean'],
  2711: ['orange'],
  3708: ['canola', 'rapeseed'],
  // animals
  10090: ['mouse', 'house mouse'],
  9598: ['chimp', 'chimpanzee'],
  9913: ['cow', 'cattle'],
  9544: ['monkey'],
  8839: ['duck'],
  8030: ['salmon'],
  8364: ['frog'],
  7227: ['fly', 'fruit fly'],
  6239: ['worm'],
  7460: ['bee', 'honeybee'],
  7165: ['mosquito'],
  180454: ['mosquito'],
  7091: ['silkworm'],
  // viruses
  2697049: ['covid-19'],
  10244: ['mpox'],
}
