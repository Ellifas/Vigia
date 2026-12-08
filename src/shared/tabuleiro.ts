// Geometria do tabuleiro do PvP ranqueado do pokeidle.io.
// 30 casas em 5 fileiras (fileira 0 = linha de frente, encostada no inimigo; 4 = fundo).
// Larguras: 6, 8, 8, 4, 4. Coordenadas cx/cy em tiles do mapa, usadas só para desenhar e medir distância.

export const MAX_NO_TABULEIRO = 5

const FILEIRAS = [
  { cy: 13, de: 12, ate: 17 },
  { cy: 14, de: 11, ate: 18 },
  { cy: 15, de: 11, ate: 18 },
  { cy: 16, de: 13, ate: 16 },
  { cy: 17, de: 13, ate: 16 },
] as const

export interface Casa {
  casa: number
  fileira: number
  coluna: number
  cx: number
  cy: number
}

export const CASAS: Casa[] = (() => {
  const l: Casa[] = []
  FILEIRAS.forEach((f, fileira) => {
    for (let cx = f.de; cx <= f.ate; cx++) l.push({ casa: l.length, fileira, coluna: cx - f.de, cx, cy: f.cy })
  })
  return l
})()

export const TOTAL_CASAS = CASAS.length
export const MIN_CX = 11
export const MAX_CX = 18

export function distancia(a: number, b: number): number {
  const ca = CASAS[a]
  const cb = CASAS[b]
  if (!ca || !cb) return Infinity
  return Math.max(Math.abs(ca.cx - cb.cx), Math.abs(ca.cy - cb.cy))
}

// Alcance de ataque (1 = corpo a corpo, 2..4 = à distância), derivado dos atributos base:
// folga = SpAtk - max(Atk, HP). <=0 → 1; <25 → 2; <50 → 3; senão 4.
export function alcancePorAtributos(baseHp: number, baseAtk: number, baseSpAtk: number): number {
  const folga = baseSpAtk - Math.max(baseAtk, baseHp)
  if (folga <= 0) return 1
  if (folga < 25) return 2
  if (folga < 50) return 3
  return 4
}

// Fileiras preferidas por alcance quando não há dado de meta. Medido nos times do top (dez/2026):
// corpo a corpo na frente (62%), alcance 2 na 2ª fileira (55%), alcance 3 e 4 no meio (48% / 40%).
const FILEIRA_IDEAL: Record<number, number[]> = {
  1: [0, 1, 3, 2, 4],
  2: [1, 2, 0, 3, 4],
  3: [2, 1, 3, 0, 4],
  4: [2, 3, 4, 1, 0],
}

function ordemCentralDaFileira(f: number): number[] {
  const casas = CASAS.filter((c) => c.fileira === f)
  const meio = (casas.length - 1) / 2
  return [...casas].sort((a, b) => Math.abs(a.coluna - meio) - Math.abs(b.coluna - meio)).map((c) => c.casa)
}

export function prioridadePadrao(alcance: number): number[] {
  const fileiras = FILEIRA_IDEAL[Math.min(4, Math.max(1, alcance | 0))]
  return fileiras.flatMap(ordemCentralDaFileira)
}

export interface Sugestao {
  speciesId: number
  casa: number
  confianca: number // 0..1: fração estimada dos top players que usam essa fileira para esse Pokémon
  fonte: 'meta' | 'padrao'
  porFileira: number[] // distribuição estimada (frente→fundo), soma 1
}

export interface EstatPosicoes {
  // fileiras[speciesId] = quantas vezes a espécie foi vista em cada fileira (0..4) nos times do top
  fileiras: Map<number, number[]>
  // porAlcance[alcance] = idem, somando todas as espécies daquele alcance
  porAlcance: Record<number, number[]>
}

export function estatisticasDePosicao(times: { speciesId: number; casa?: number; alcance?: number }[][]): EstatPosicoes {
  const fileiras = new Map<number, number[]>()
  const porAlcance: Record<number, number[]> = {}
  for (const t of times)
    for (const p of t) {
      if (p.casa == null || !CASAS[p.casa]) continue
      const f = CASAS[p.casa].fileira
      const r = fileiras.get(p.speciesId) ?? [0, 0, 0, 0, 0]
      r[f]++
      fileiras.set(p.speciesId, r)
      ;(porAlcance[p.alcance ?? 1] ??= [0, 0, 0, 0, 0])[f]++
    }
  return { fileiras, porAlcance }
}

// Peso do padrão por alcance, em "partidas fictícias". Validado com deixa-um-de-fora nos times do top:
// a espécie sozinha erra mais que o alcance (amostras pequenas), então o padrão do alcance pesa bastante.
export const PESO_ALCANCE = 20

export function distribuicaoDeFileira(speciesId: number, alcance: number, est: EstatPosicoes, k = PESO_ALCANCE): { dist: number[]; amostras: number } {
  const r = est.fileiras.get(speciesId) ?? [0, 0, 0, 0, 0]
  const pr = est.porAlcance[alcance]
  const tp = pr ? pr.reduce((a, b) => a + b, 0) : 0
  let prior: number[]
  if (tp) prior = pr.map((v) => v / tp)
  else {
    // Sem dados: usa a ordem de preferência fixa, com pesos decrescentes.
    const pesosPorRank = [0.6, 0.2, 0.1, 0.06, 0.04]
    const ordem = FILEIRA_IDEAL[Math.min(4, Math.max(1, alcance | 0))]
    prior = [0, 1, 2, 3, 4].map((f) => pesosPorRank[ordem.indexOf(f)])
  }
  const sc = r.map((v, i) => v + k * prior[i])
  const s = sc.reduce((a, b) => a + b, 0) || 1
  return { dist: sc.map((v) => v / s), amostras: r.reduce((a, b) => a + b, 0) }
}

// Sugere casas para um time: escolhe a fileira mais provável (espécie + padrão do alcance) e, dentro
// dela, a casa mais central livre (os top players preferem o centro em todas as fileiras).
export function sugerirPosicoes(time: { speciesId: number; alcance: number }[], est: EstatPosicoes): Sugestao[] {
  const usadas = new Set<number>()
  const saida = new Map<number, Sugestao>()
  const itens = time.map((p) => ({ p, ...distribuicaoDeFileira(p.speciesId, p.alcance, est) }))
  // Quem tem preferência mais forte escolhe primeiro.
  itens.sort((a, b) => Math.max(...b.dist) - Math.max(...a.dist))
  for (const { p, dist, amostras } of itens) {
    const fileirasEmOrdem = [0, 1, 2, 3, 4].sort((a, b) => dist[b] - dist[a])
    let casa = -1
    let fileiraUsada = -1
    for (const f of fileirasEmOrdem) {
      const livre = ordemCentralDaFileira(f).find((c) => !usadas.has(c))
      if (livre != null) {
        casa = livre
        fileiraUsada = f
        break
      }
    }
    usadas.add(casa)
    saida.set(p.speciesId, { speciesId: p.speciesId, casa, confianca: dist[fileiraUsada], fonte: amostras > 0 ? 'meta' : 'padrao', porFileira: dist })
  }
  return time.map((p) => saida.get(p.speciesId)!)
}
