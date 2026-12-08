import type { Live, Plataforma } from '@shared/types'

// Rodízio: decide quais lives NO AR ficam com o player aberto. Até N por plataforma; as outras no ar esperam na fila
// (sem página, custo zero). Quando uma sai do ar, a vaga vai na hora para a próxima da fila. Se houver fila, a cada
// X min a que está há mais tempo tocando cede a vez à que menos assistiu hoje. Uma live que toca há 45+ min sem
// ganhar nenhum ponto (medido pelo auditor) vai para o fim da fila, se houver outra esperando.

export interface InfoRodizio {
  noAr: (l: Live) => boolean
  assistidoHojeS: (l: Live) => number
  /** Pontos ganhos desde t (undefined = ainda não há leituras suficientes para dizer). */
  ganhoDesde: (l: Live, t: number) => number | undefined
}

const SEM_PONTOS_MIN = 45

export class Rodizio {
  private desde = new Map<string, number>() // id -> quando começou a tocar (nesta vez)
  private semPontos = new Map<string, number>() // id -> quando foi marcada (vale 2 h)

  /** A cada 5 s. Devolve o conjunto de ids que podem ter o player aberto. */
  tique(lives: Live[], max: Record<Plataforma, number>, rodizioMin: number, info: InfoRodizio): Set<string> {
    const agora = Date.now()
    for (const [id, em] of this.semPontos) if (agora - em > 2 * 3_600_000) this.semPontos.delete(id)
    for (const p of ['twitch', 'kick'] as Plataforma[]) {
      const noAr = lives.filter((l) => l.ativa && l.plataforma === p && info.noAr(l))
      // Saiu do ar (ou foi removida): libera a vaga na hora.
      for (const id of [...this.desde.keys()])
        if (lives.find((l) => l.id === id)?.plataforma === p && !noAr.some((l) => l.id === id)) this.desde.delete(id)
      for (const id of [...this.desde.keys()]) if (!lives.some((l) => l.id === id)) this.desde.delete(id)

      const tocando = () => noAr.filter((l) => this.desde.has(l.id))
      // Ordem da fila: sem a marca "não pontua" primeiro, depois quem menos assistiu hoje, depois a ordem da lista.
      const fila = () =>
        noAr
          .filter((l) => !this.desde.has(l.id))
          .sort((a, b) => Number(this.semPontos.has(a.id)) - Number(this.semPontos.has(b.id)) || info.assistidoHojeS(a) - info.assistidoHojeS(b))

      // Sobrou vaga (ou o limite subiu): preenche. Limite desceu: tira as que estão há mais tempo.
      const limite = Math.max(0, max[p])
      for (const l of fila()) if (tocando().length < limite) this.desde.set(l.id, agora)
      const excesso = tocando().sort((a, b) => this.desde.get(a.id)! - this.desde.get(b.id)!)
      while (excesso.length > limite) this.desde.delete(excesso.shift()!.id)

      // Não pontua: tocando há 45+ min e o auditor não viu ganho nenhum nesse tempo.
      for (const l of tocando()) {
        const ini = this.desde.get(l.id)!
        if (agora - ini < SEM_PONTOS_MIN * 60_000) continue
        const g = info.ganhoDesde(l, ini + 5 * 60_000)
        if (g === 0) this.semPontos.set(l.id, agora)
        else if (g && g > 0) this.semPontos.delete(l.id)
      }

      const proxima = fila()[0]
      if (!proxima) continue
      // Troca quem não pontua por alguém da fila (que não esteja também marcado).
      const ruim = tocando().find((l) => this.semPontos.has(l.id))
      if (ruim && !this.semPontos.has(proxima.id)) {
        this.desde.delete(ruim.id)
        this.desde.set(proxima.id, agora)
        continue
      }
      // Rodízio por tempo.
      if (rodizioMin > 0) {
        const maisAntiga = tocando().sort((a, b) => this.desde.get(a.id)! - this.desde.get(b.id)!)[0]
        if (maisAntiga && agora - this.desde.get(maisAntiga.id)! >= rodizioMin * 60_000) {
          this.desde.delete(maisAntiga.id)
          this.desde.set(proxima.id, agora)
        }
      }
    }
    return new Set(this.desde.keys())
  }

  status(id: string, noAr: boolean) {
    return {
      naFila: noAr && !this.desde.has(id),
      tocandoDesde: this.desde.get(id),
      semPontos: this.semPontos.has(id) || undefined,
    }
  }
}
