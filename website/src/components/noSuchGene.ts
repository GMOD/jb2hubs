// NCBI knows no such gene in the species, which the page words for a reader and
// answers with another species to try.
export class NoSuchGene extends Error {
  query: string
  constructor(query: string, taxId: number) {
    super(`No gene "${query}" in taxon ${taxId}`)
    this.name = 'NoSuchGene'
    this.query = query
  }
}
