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

export interface JogadorQualidade {
  pos?: number
  pontos?: number
  vitorias?: number
  derrotas?: number
}

// Peso contínuo baseado no quão forte é o jogador no ranking:
// combina posição no ranking (curva suave), taxa de vitória suavizada (evita viés de poucas partidas) e pontos (PR).
// Ex.: #1 com 80% WR e 2000 pts ≈ 5,7×; #50 com 60% WR e 1650 pts ≈ 2,1×; #200 com 50% WR e 1400 pts ≈ 1,2×.
export function pesoDoJogador(j?: JogadorQualidade): number {
  if (!j) return 1
  const fatorPos = j.pos != null && j.pos > 0 ? 1 + 2.5 / (1 + (Math.max(1, j.pos) - 1) / 20) : 1
  const v = Math.max(0, j.vitorias ?? 0)
  const d = Math.max(0, j.derrotas ?? 0)
  const total = v + d
  // Suavização bayesiana com prior de 50% (10 partidas fictícias) para amostras pequenas não distorcerem o peso.
  const fatorWr = total > 0 ? 0.6 + ((v + 5) / (total + 10)) * 0.8 : 1
  const fatorPts = j.pontos != null && j.pontos > 0 ? Math.max(0.85, Math.min(1.35, 0.85 + Math.max(0, j.pontos - 1200) / 1600)) : 1
  return Math.round(fatorPos * fatorWr * fatorPts * 100) / 100
}

export interface CasaPreferida {
  casa: number
  pct: number // 0..1 ponderado pela qualidade dos jogadores
  usos: number // contagem bruta de times do top
}

export interface Sugestao {
  speciesId: number
  casa: number
  confianca: number // 0..1: fração ponderada naquela casa exata (meta-casa) ou fileira (meta/padrao)
  fonte: 'comp-exata' | 'meta-casa' | 'meta' | 'padrao'
  porFileira: number[] // distribuição ponderada (frente→fundo), soma 1
  topCasas: CasaPreferida[] // até 3 casas exatas mais usadas (ordenadas por peso de qualidade)
  amostras: number
  jogadorRef?: { nick: string; pos: number; peso: number }
}

export interface EstatPosicoes {
  // fileiras[speciesId] = peso acumulado em cada fileira (0..4) nos times do top
  fileiras: Map<number, number[]>
  // casas[speciesId] = peso acumulado por casa exata (0..29) ponderado pela qualidade do jogador
  casas: Map<number, Map<number, number>>
  // usosBrutos[speciesId] = contagem real (sem peso) por casa exata
  usosBrutos: Map<number, Map<number, number>>
  // porAlcance[alcance] = idem por alcance
  porAlcance: Record<number, number[]>
}

type PkPosicao = { speciesId: number; casa?: number; alcance?: number }
type EntradaTime = PkPosicao[] | (JogadorQualidade & { pks: PkPosicao[] })

export interface ReferenciaComp extends JogadorQualidade {
  nick: string
  pos: number
  pks: { speciesId: number; casa?: number }[]
}

// Verifica se um time do Top usa exatamente a mesma composição fechada (mesmo tamanho e mesmas espécies).
export function ehComposicaoFechada(timeSpeciesIds: number[], pks: { speciesId: number }[]): boolean {
  if (!timeSpeciesIds.length || pks.length !== timeSpeciesIds.length) return false
  const a = [...timeSpeciesIds].sort((x, y) => x - y)
  const b = pks.map((p) => p.speciesId).sort((x, y) => x - y)
  return a.every((id, i) => id === b[i])
}

// Retorna todos os jogadores do Top que usam essa mesma composição fechada (com casas válidas),
// ordenados do melhor jogador para o menos ranqueado (maior peso de qualidade primeiro).
export function buscarCompsFechadas<T extends ReferenciaComp>(timeSpeciesIds: number[], jogadores: T[]): T[] {
  if (!timeSpeciesIds.length) return []
  return jogadores
    .filter((j) => ehComposicaoFechada(timeSpeciesIds, j.pks) && j.pks.every((p) => p.casa != null && !!CASAS[p.casa]))
    .sort((a, b) => pesoDoJogador(b) - pesoDoJogador(a) || a.pos - b.pos)
}

export function estatisticasDePosicao(times: EntradaTime[]): EstatPosicoes {
  const fileiras = new Map<number, number[]>()
  const casas = new Map<number, Map<number, number>>()
  const usosBrutos = new Map<number, Map<number, number>>()
  const porAlcance: Record<number, number[]> = {}

  for (const entrada of times) {
    const pks = Array.isArray(entrada) ? entrada : entrada.pks
    const peso = Array.isArray(entrada) ? 1 : pesoDoJogador(entrada)
    for (const p of pks) {
      if (p.casa == null || !CASAS[p.casa]) continue
      const f = CASAS[p.casa].fileira
      const r = fileiras.get(p.speciesId) ?? [0, 0, 0, 0, 0]
      r[f] += peso
      fileiras.set(p.speciesId, r)

      let mc = casas.get(p.speciesId)
      if (!mc) {
        mc = new Map()
        casas.set(p.speciesId, mc)
      }
      mc.set(p.casa, (mc.get(p.casa) ?? 0) + peso)

      let ub = usosBrutos.get(p.speciesId)
      if (!ub) {
        ub = new Map()
        usosBrutos.set(p.speciesId, ub)
      }
      ub.set(p.casa, (ub.get(p.casa) ?? 0) + 1)

      const pa = (porAlcance[p.alcance ?? 1] ??= [0, 0, 0, 0, 0])
      pa[f] += peso
    }
  }
  return { fileiras, casas, usosBrutos, porAlcance }
}

// Peso do padrão por alcance, em "partidas fictícias".
export const PESO_ALCANCE = 20

export function distribuicaoDeFileira(speciesId: number, alcance: number, est: EstatPosicoes, k = PESO_ALCANCE): { dist: number[]; amostras: number } {
  const r = est.fileiras.get(speciesId) ?? [0, 0, 0, 0, 0]
  const pr = est.porAlcance[alcance]
  const tp = pr ? pr.reduce((a, b) => a + b, 0) : 0
  let prior: number[]
  if (tp) prior = pr.map((v) => v / tp)
  else {
    const pesosPorRank = [0.6, 0.2, 0.1, 0.06, 0.04]
    const ordem = FILEIRA_IDEAL[Math.min(4, Math.max(1, alcance | 0))]
    prior = [0, 1, 2, 3, 4].map((f) => pesosPorRank[ordem.indexOf(f)])
  }
  const sc = r.map((v, i) => v + k * prior[i])
  const s = sc.reduce((a, b) => a + b, 0) || 1
  const ub = est.usosBrutos.get(speciesId)
  const amostras = ub ? [...ub.values()].reduce((a, b) => a + b, 0) : 0
  return { dist: sc.map((v) => v / s), amostras }
}

function topCasasDaEspecie(speciesId: number, est: EstatPosicoes): CasaPreferida[] {
  const mapaPeso = est.casas.get(speciesId)
  const mapaBruto = est.usosBrutos.get(speciesId)
  const totalPeso = mapaPeso ? [...mapaPeso.values()].reduce((s, v) => s + v, 0) : 0
  if (!mapaPeso) return []
  return [...mapaPeso.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([casa, peso]) => ({
      casa,
      usos: mapaBruto?.get(casa) ?? Math.round(peso),
      pct: totalPeso ? peso / totalPeso : 0,
    }))
}

// Sugere casas para um time:
// 1) Se houver uma `referencia` (composição fechada igual no Top ou jogador escolhido), aplica as casas exatas dele.
// 2) Para os demais slots, aloca na casa exata de maior peso ponderado pela qualidade dos jogadores (ou centro da fileira).
export function sugerirPosicoes(
  time: { speciesId: number; alcance: number }[],
  est: EstatPosicoes,
  referencia?: ReferenciaComp | null,
): Sugestao[] {
  const usadas = new Set<number>()
  const saida = new Array<Sugestao>(time.length)
  const pendentes: number[] = []

  if (referencia) {
    const pesoRef = pesoDoJogador(referencia)
    const disponiveisRef = referencia.pks.filter((p) => p.casa != null && CASAS[p.casa])
    const consumidosRef = new Set<number>()
    time.forEach((p, idx) => {
      const refIdx = disponiveisRef.findIndex((r, i) => !consumidosRef.has(i) && r.speciesId === p.speciesId && !usadas.has(r.casa!))
      if (refIdx >= 0) {
        consumidosRef.add(refIdx)
        const casa = disponiveisRef[refIdx].casa!
        usadas.add(casa)
        const distInfo = distribuicaoDeFileira(p.speciesId, p.alcance, est)
        saida[idx] = {
          speciesId: p.speciesId,
          casa,
          confianca: 1,
          fonte: 'comp-exata',
          porFileira: distInfo.dist,
          topCasas: topCasasDaEspecie(p.speciesId, est).slice(0, 3),
          amostras: distInfo.amostras,
          jogadorRef: { nick: referencia.nick, pos: referencia.pos, peso: pesoRef },
        }
      } else {
        pendentes.push(idx)
      }
    })
  } else {
    time.forEach((_p, idx) => pendentes.push(idx))
  }

  const itens = pendentes.map((idx) => {
    const p = time[idx]
    const distInfo = distribuicaoDeFileira(p.speciesId, p.alcance, est)
    const topCasas = topCasasDaEspecie(p.speciesId, est)
    const mapaPeso = est.casas.get(p.speciesId)
    const pesoTotal = mapaPeso ? [...mapaPeso.values()].reduce((s, v) => s + v, 0) : 0
    const conviccao = topCasas.length && distInfo.amostras >= 2 ? topCasas[0].pct + Math.min(0.3, pesoTotal * 0.008) : Math.max(...distInfo.dist) * 0.5
    return { idx, p, ...distInfo, topCasas, pesoTotal, conviccao }
  })

  itens.sort((a, b) => b.conviccao - a.conviccao || b.pesoTotal - a.pesoTotal)

  for (const { idx, p, dist, amostras, topCasas } of itens) {
    let casa = -1
    let confianca = 0
    let fonte: Sugestao['fonte'] = amostras > 0 ? 'meta' : 'padrao'

    if (amostras >= 2) {
      const melhorLivre = topCasas.find((x) => !usadas.has(x.casa))
      if (melhorLivre) {
        casa = melhorLivre.casa
        confianca = melhorLivre.pct
        fonte = 'meta-casa'
      }
    }

    if (casa < 0) {
      const fileirasEmOrdem = [0, 1, 2, 3, 4].sort((a, b) => dist[b] - dist[a])
      for (const f of fileirasEmOrdem) {
        const livre = ordemCentralDaFileira(f).find((c) => !usadas.has(c))
        if (livre != null) {
          casa = livre
          confianca = dist[f]
          break
        }
      }
    }

    usadas.add(casa)
    saida[idx] = {
      speciesId: p.speciesId,
      casa,
      confianca,
      fonte,
      porFileira: dist,
      topCasas: topCasas.slice(0, 3),
      amostras,
    }
  }

  return saida
}
