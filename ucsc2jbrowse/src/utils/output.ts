// Lines to stdout a megabyte at a time, waiting for a slow reader: a process.stdout
// write per line costs more than converting it.
export class Output {
  private chunks: string[] = []
  private size = 0

  async write(line: string) {
    this.chunks.push(line, '\n')
    this.size += line.length + 1
    if (this.size > 1 << 20) {
      await this.flush()
    }
  }

  async flush() {
    const text = this.chunks.join('')
    this.chunks = []
    this.size = 0
    if (!process.stdout.write(text)) {
      await new Promise(resolve => process.stdout.once('drain', resolve))
    }
  }
}
