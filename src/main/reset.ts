import type { Config, EstadoReset } from '@shared/types'

// Reset das páginas: recarrega contas e/ou lives para devolver a memória que elas acumulam com o tempo
// (a página do jogo cresce ~60–150 MB por hora). Três gatilhos:
//  - nos horários que você escolher (Ajustes → Reset das páginas);
//  - pelo botão "Resetar agora";
//  - sozinho, só aquela página, quando ela passa do limite de memória.
// Recarrega UMA página por vez, com intervalo, para não dar pico de processador e memória.

export interface PaginaReset {
  chave: string // 'conta:<id>' | 'live:<id>'
  tipo: 'conta' | 'live'
  nome: string
  memoriaMB: () => number | undefined
  recarregar: () => void
}

const INTERVALO_ENTRE_PAGINAS_MS = 20_000
const ESPERA_APOS_RESET_MS = 30 * 60_000 // a mesma página não é recarregada pelo limite de memória de novo antes disso

export class Reset {
  private fila: { p: PaginaReset; motivo: string }[] = []
  private ultimaRecarga = 0
  private feitos = new Set<string>() // "2026-12-16 05:00": horário já executado hoje
  private recarregadaEm = new Map<string, number>()
  private ultimo?: { em: number; motivo: string; paginas: number }

  constructor(
    private g: {
      cfg: () => Config['reset']
      paginas: () => PaginaReset[]
      anotar: (t: string) => void
      mudou: () => void
    },
  ) {}

  /** Botão "Resetar agora": todas as contas e lives abertas. */
  agora(): string {
    const n = this.enfileirar(this.g.paginas(), 'botão "Resetar agora"')
    return n ? `Recarregando ${n} página(s), uma a cada ${INTERVALO_ENTRE_PAGINAS_MS / 1000} s.` : 'Nada para recarregar agora (já está na fila ou não há páginas abertas).'
  }

  /** A cada 5 s, chamado pelo laço principal. */
  tique() {
    const c = this.g.cfg()
    const agora = new Date()
    // 1) Horários marcados.
    const hhmm = `${String(agora.getHours()).padStart(2, '0')}:${String(agora.getMinutes()).padStart(2, '0')}`
    const dia = agora.toLocaleDateString('sv-SE')
    for (const h of c.horarios) {
      const chave = `${dia} ${h}`
      if (h !== hhmm || this.feitos.has(chave)) continue
      this.feitos.add(chave)
      const alvo = this.g.paginas().filter((p) => (p.tipo === 'conta' ? c.contas : c.lives))
      this.enfileirar(alvo, `horário marcado (${h})`)
    }
    if (this.feitos.size > 50) this.feitos = new Set([...this.feitos].slice(-20))

    // 2) Limite de memória por página.
    for (const p of this.g.paginas()) {
      const limite = p.tipo === 'conta' ? c.limiteMBConta : c.limiteMBLive
      const mem = p.memoriaMB()
      if (!limite || !mem || mem <= limite) continue
      if (Date.now() - (this.recarregadaEm.get(p.chave) ?? 0) < ESPERA_APOS_RESET_MS) continue
      this.enfileirar([p], `passou de ${limite} MB (estava com ${mem} MB)`)
    }

    // 3) Uma página por vez.
    if (this.fila.length && Date.now() - this.ultimaRecarga >= INTERVALO_ENTRE_PAGINAS_MS) {
      const { p, motivo } = this.fila.shift()!
      this.ultimaRecarga = Date.now()
      this.recarregadaEm.set(p.chave, Date.now())
      const mem = p.memoriaMB()
      this.g.anotar(`Reset: recarregando ${p.tipo === 'conta' ? 'a conta' : 'a live'} ${p.nome}${mem ? ` (${mem} MB)` : ''} — ${motivo}.`)
      try {
        p.recarregar()
      } catch {
        /* página fechou no meio do caminho */
      }
      this.g.mudou()
    }
  }

  estado(): EstadoReset {
    const c = this.g.cfg()
    return { naFila: this.fila.length, proximo: proximoHorario(c.horarios), ultimo: this.ultimo }
  }

  private enfileirar(paginas: PaginaReset[], motivo: string): number {
    let n = 0
    for (const p of paginas) {
      if (this.fila.some((f) => f.p.chave === p.chave)) continue
      this.fila.push({ p, motivo })
      n++
    }
    if (n) {
      this.ultimo = { em: Date.now(), motivo, paginas: n }
      if (n > 1) this.g.anotar(`Reset: ${n} páginas na fila — ${motivo}.`)
      this.g.mudou()
    }
    return n
  }
}

/** "HH:MM" válido. */
export const horarioValido = (h: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(h)

function proximoHorario(horarios: string[]): string | undefined {
  const validos = horarios.filter(horarioValido).sort()
  if (!validos.length) return undefined
  const agora = new Date()
  const atual = `${String(agora.getHours()).padStart(2, '0')}:${String(agora.getMinutes()).padStart(2, '0')}`
  const hoje = validos.find((h) => h > atual)
  return hoje ? `hoje às ${hoje}` : `amanhã às ${validos[0]}`
}
