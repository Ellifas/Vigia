import { execFile } from 'node:child_process'
import { constants, setPriority } from 'node:os'
import { ultimaMedicao } from './monitor'

// Modo jogo: com um jogo da lista aberto (CS2 etc.), o Vigia sai da frente. As lives param (todas vão para a fila,
// sem página aberta = sem vídeo baixando), as contas viram print (o jogo do pokeidle continua rodando, só não é
// desenhado) e todos os processos do Vigia ficam com prioridade "abaixo do normal", então o Windows dá a CPU para o
// seu jogo primeiro. Fechou o jogo: tudo volta como estava. Só lê a lista de processos do Windows; não mexe no jogo.

const PASSO_MS = 10_000
const SAIR_DEPOIS = 2 // checagens seguidas sem o jogo antes de sair (o jogo pode reiniciar ao atualizar)

export function listaDeJogos(texto: string): string[] {
  return texto
    .split(/[,;\n]/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .map((s) => (s.endsWith('.exe') ? s : `${s}.exe`))
}

function processosAbertos(): Promise<Set<string>> {
  return new Promise((ok) => {
    execFile('tasklist', ['/FO', 'CSV', '/NH'], { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (erro, saida) => {
      if (erro) return ok(new Set())
      const nomes = new Set<string>()
      for (const linha of saida.split(/\r?\n/)) {
        const m = linha.match(/^"([^"]+)"/)
        if (m) nomes.add(m[1].toLowerCase())
      }
      ok(nomes)
    })
  })
}

function prioridade(baixa: boolean) {
  const p = baixa ? constants.priority.PRIORITY_BELOW_NORMAL : constants.priority.PRIORITY_NORMAL
  for (const m of ultimaMedicao()) { // a medição do ciclo (consultar de novo zeraria a CPU medida)
    try {
      setPriority(m.pid, p)
    } catch {
      /* processo já fechou */
    }
  }
}

export class ModoJogo {
  /** Executável do jogo que ligou o modo (null = desligado). */
  jogo: string | null = null
  private faltas = 0
  private ocupado = false

  constructor(
    private config: () => { ativo: boolean; jogos: string },
    private mudou: (jogo: string | null) => void,
  ) {}

  iniciar() {
    if (process.platform !== 'win32') return
    setInterval(() => void this.checar(), PASSO_MS)
    void this.checar()
  }

  private async checar() {
    if (this.ocupado) return
    this.ocupado = true
    try {
      const c = this.config()
      const lista = listaDeJogos(c.jogos)
      let achado: string | null = null
      if (c.ativo && lista.length) {
        const abertos = await processosAbertos()
        if (process.env.VIGIA_JOGO) abertos.add(process.env.VIGIA_JOGO.toLowerCase()) // teste: finge que esse jogo está aberto
        achado = lista.find((j) => abertos.has(j)) ?? null
      }      if (achado) {
        this.faltas = 0
        if (this.jogo !== achado) {
          this.jogo = achado
          this.mudou(achado)
        }
        prioridade(true) // de novo a cada checagem: pega processos novos (página recarregada etc.)
      } else if (this.jogo) {
        if (c.ativo && ++this.faltas < SAIR_DEPOIS) return
        this.jogo = null
        this.faltas = 0
        prioridade(false)
        this.mudou(null)
      }
    } finally {
      this.ocupado = false
    }
  }
}
