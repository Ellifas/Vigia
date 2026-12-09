// Regras de taxa progressiva do mercado, câmbio, elegibilidade e constantes da Calculadora
// alinhadas ao pokepocketferramentas (ginasios.mjs, nota-pokemon.mjs e ui.js).

import type { MoedaMercado, StatsSeis } from './types'

export const TIPOS_POKEMON = [
    'NORMAL', 'FIRE', 'WATER', 'GRASS', 'ELECTRIC', 'ICE', 'FIGHTING', 'POISON', 'GROUND',
    'FLYING', 'PSYCHIC', 'BUG', 'ROCK', 'GHOST', 'DRAGON', 'DARK', 'STEEL', 'FAIRY',
] as const

export const BONUS_POTENCIA_PCT: Record<number, number> = {
    1: 0,
    2: 5,
    3: 10,
    4: 25,
    5: 100,
}

export const STATS_ORDEM: [keyof StatsSeis, string][] = [
    ['hp', 'HP'],
    ['atk', 'ATK'],
    ['def', 'DEF'],
    ['spAtk', 'SP.ATK'],
    ['spDef', 'SP.DEF'],
    ['speed', 'VEL'],
]

// Faixas progressivas de taxa em Gemas (em basis points): 13% até 500, 10% de 501 a 5.000, 7,5% acima.
const TAXA_FAIXAS_ORB: [number, number][] = [
    [500, 1300],
    [5000, 1000],
    [Infinity, 750],
]

export function liquidoAposTaxa(total: number, moeda: MoedaMercado): number {
    const t = Math.floor(Number(total) || 0)
    if (t <= 0) return 0
    if (moeda === 'gold') return Math.floor((t * 8500) / 10000)
    let piso = 0
    let bp = 0
    for (const [ate, bpFaixa] of TAXA_FAIXAS_ORB) {
        const teto = Math.min(t, ate)
        if (teto <= piso) break
        bp += (teto - piso) * bpFaixa
        piso = teto
    }
    return t - Math.min(t, Math.ceil(bp / 10000))
}

export function taxaMercadoPct(total: number, moeda: MoedaMercado): number {
    const t = Math.floor(Number(total) || 0)
    if (t <= 0) return moeda === 'gold' ? 15 : 13
    const liq = liquidoAposTaxa(t, moeda)
    return Math.round(((t - liq) / t) * 1000) / 10
}

export function melhorMoedaVenda(gemasJusto?: number | null, coinsJusto?: number | null, cambio?: number | null) {
    if (!gemasJusto || !coinsJusto || !cambio || cambio <= 0) return null
    const viaGemas = liquidoAposTaxa(gemasJusto, 'orb') * cambio
    const viaCoins = liquidoAposTaxa(coinsJusto, 'gold')
    if (viaGemas <= 0 || viaCoins <= 0) return null
    const r = viaGemas / viaCoins
    if (Math.abs(r - 1) < 0.05) return null
    return { moeda: (r > 1 ? 'orb' : 'gold') as MoedaMercado, ganhoPct: Math.round((Math.max(r, 1 / r) - 1) * 100) }
}

export function nivelNoGinasio(level: number): number {
    const n = Math.max(1, Math.floor(Number(level) || 1))
    if (n <= 150) return n
    return Math.max(150, Math.round(150 * Math.pow(n / 150, 0.45)))
}

export function distribuirIvTotal(ivTotal: number): StatsSeis {
    const s = Math.min(192, Math.max(6, Math.round(Number(ivTotal) || 6)))
    const med = Math.floor(s / 6)
    let rest = s - med * 6
    const add = () => (rest > 0 ? (rest--, 1) : 0)
    return {
        hp: Math.min(32, med + add()),
        atk: Math.min(32, med + add()),
        def: Math.min(32, med + add()),
        spAtk: Math.min(32, med + add()),
        spDef: Math.min(32, med + add()),
        speed: Math.min(32, med + add()),
    }
}

export function elegivelMercado(p: { level: number; nota?: number | null; shiny: boolean; potencia: number; lendario?: boolean }) {
    if (p.shiny || p.potencia >= 5 || p.lendario) {
        const razoes = [p.shiny && 'Shiny', p.potencia >= 5 && 'P5', p.lendario && 'Lendário/Mítico'].filter(Boolean).join(', ')
        return { elegivel: true, motivo: `Elegível em qualquer nível/nota (${razoes}).` }
    }
    const faltas: string[] = []
    if (p.level < 50) faltas.push(`precisa de Nível 50+ (atual: ${p.level})`)
    if (p.nota != null && p.nota < 3.5) faltas.push(`precisa de Nota 3,5+ (atual: ${p.nota.toFixed(3)})`)
    if (faltas.length) return { elegivel: false, motivo: `Fora do Mercado: ${faltas.join(' e ')}.` }
    return { elegivel: true, motivo: 'Pode ser anunciado no Mercado (Nv. 50+ e Nota 3,5+).' }
}
