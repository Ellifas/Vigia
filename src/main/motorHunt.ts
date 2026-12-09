import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type {
    HuntBikeInfo,
    HuntBolaInfo,
    HuntLinha,
    HuntObjetivo,
    HuntOpcoes,
    HuntPedidoAnalise,
    HuntResultadoAnalise,
    HuntServidorEstado,
    HuntStatusMotor,
    StatsSeis,
} from '@shared/types'
import { carregarMotorCalc, obterContextoCalc } from './motorCalc'
import { pastaDados } from './store'

// Motor oficial de Melhor Hunt baseado em pokepocketferramentas/hunt/motor-hunt.js:
// reutiliza os módulos .mjs oficiais do jogo já cacheados pelo motorCalc e baixa o catálogo
// de hunts, ritmos medidos no jogo, constantes e estado ao vivo do servidor.

const BASE_HUNT_DADOS = 'https://iampiscis.github.io/pokepocketferramentas/hunt/dados/'
const URL_SERVIDOR_RAMO = 'https://raw.githubusercontent.com/iampiscis/pokepocketferramentas/servidor/servidor.json'

const MODULOS_HUNT: Record<string, string> = {
    cooldown: 'cooldown-golpes.mjs',
    recompensa: 'recompensa-hunt.mjs',
    sazonal: 'dia-sazonal.mjs',
    tipos: 'tipo-efetividade.mjs',
    guild: 'guild-boost.mjs',
    prey: 'prey.mjs',
    bestiario: 'bestiario.mjs',
    ovo: 'ovo-shiny.mjs',
    degrau: 'captura-degrau.mjs',
    atrasados: 'boost-atrasados.mjs',
    bike: 'bicicletas.mjs',
    pedras: 'loot-pedras.mjs',
    obediencia: 'pokemon-nivel-treinador.mjs',
    tm: 'tm-elemental.mjs',
    gi: 'ginasios.mjs',
    guildPremios: 'guild-premios.mjs',
}

const REGRAS = {
    stab: 1.5,
    gapJogadorMs: 900,
    gapSelvagemS: 1.4,
    investidaPower: 30,
    investidaCdMs: 2000,
    pisoCdMs: 400,
    msPorIvSpd: 10,
    hpCombateMult: 12,
    hpCombateMin: 24,
    ivSelvagemMedio: 16,
    poderMinimo: 15,
    amostrasHp: 32,
    maxAtaquesPorAbate: 4000,
    respawnS: 3,
    maxArremessosH: 3000,
    distMorteTiles: 20.6,
    heroiSPorTile: 0.51,
    ruidoMapa: 0.07,
    folgaIntervaloS: 0.27,
    vipMult: 1.5,
    multHpSelvagem: 5,
    multDanoSelvagem: 1.8,
    ampliacaoHunt: 1.5,
    capturaNoCorpo: 1.4,
    minSegmentosMapa: 30,
}

const FORMA_PADRAO = { caminhada: 0.83, piso: 1.41, tau: 2.8 }
const STATS: (keyof StatsSeis)[] = ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed']
const BASE_DE: Record<keyof StatsSeis, string> = {
    hp: 'baseHp',
    atk: 'baseAtk',
    def: 'baseDef',
    spAtk: 'baseSpAtk',
    spDef: 'baseSpDef',
    speed: 'baseSpeed',
}

export const BIKES_HUNT: HuntBikeInfo[] = [
    { id: 'nenhuma', rotulo: 'Sem bike', vel: 0 },
    { id: 'comum', rotulo: 'Comum', vel: 1 },
    { id: 'incomum', rotulo: 'Incomum', vel: 1.2 },
    { id: 'rara', rotulo: 'Rara', vel: 1.6 },
    { id: 'mitica', rotulo: 'Mítica', vel: 2 },
    { id: 'lendaria', rotulo: 'Lendária', vel: 2.5 },
]

const importarEsm = new Function('u', 'return import(u)') as (u: string) => Promise<any>
const dirHunt = () => join(pastaDados(), 'calc-cache', 'hunt')

const tiposDe = (esp: any): string[] => [esp?.type1, esp?.type2].filter(Boolean).map((t: any) => String(t).toUpperCase())
const ivSpd = (iv: unknown) => Math.min(32, Math.max(1, Math.round(Number(iv) || 1)))
const cdPeloIv = (ms: number, iv: unknown) => Math.max(REGRAS.pisoCdMs, ms - ivSpd(iv) * REGRAS.msPorIvSpd)
const dano = (nivel: number, power: number, atk: number, def: number, stab: boolean, efet: number, rand: number) =>
    ((((2 * nivel) / 5 + 2) * power * Math.max(1, atk)) / Math.max(1, def) / 50 + 2) * (stab ? REGRAS.stab : 1) * efet * rand
const amplificar = (v: number, f: number) => (v === 0 || v === 1 ? v : v > 1 ? 1 + (v - 1) * f : v / f)
const normalizarBusca = (t: string) =>
    t
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim()

async function baixarTexto(url: string, timeoutMs = 15_000): Promise<string> {
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), timeoutMs)
    try {
        const r = await fetch(url, { signal: ac.signal, cache: 'no-cache' })
        if (!r.ok) throw new Error(`HTTP ${r.status} em ${url}`)
        return await r.text()
    } finally {
        clearTimeout(timer)
    }
}

interface ContextoHunt {
    mod: Record<string, any>
    especies: Map<number, any>
    gi: any
    looktypeDe: (id: number) => number | null
    versaoJogo: string | null
    hunts: any[]
    versaoHunts: string | null
    ritmo: any
    consts: any
    chaves: any
    servidor: HuntServidorEstado | null
    servidorLidoEm: number
    bolas: HuntBolaInfo[]
    regioes: string[]
}

let ctxHunt: ContextoHunt | null = null
let promessaHunt: Promise<HuntStatusMotor> | null = null
let revImport = 0

function parsearServidor(raw: any): HuntServidorEstado | null {
    if (!raw || typeof raw !== 'object') return null
    const agora = Date.now()
    const diaOk = raw.dia?.tipo && (!raw.dia.fim || Number(raw.dia.fim) > agora)
    const ev = raw.evento && (!raw.evento.terminaEm || Number(raw.evento.terminaEm) > agora) ? raw.evento : null
    return {
        diaTipo: diaOk ? String(raw.dia.tipo).toUpperCase() : null,
        diaFim: diaOk && raw.dia.fim ? Number(raw.dia.fim) : null,
        eventoTitulo: ev?.titulo ? String(ev.titulo) : null,
        xpTreinadorPct: Math.max(0, Number(ev?.xpTreinadorPct) || 0),
        xpPokemonPct: Math.max(0, Number(ev?.xpPokemonPct) || 0),
        farmPct: Math.max(0, Number(ev?.farmPct) || 0),
    }
}

async function lerServidorAoVivo(): Promise<HuntServidorEstado | null> {
    const pLocal = join(dirHunt(), 'servidor.json')
    for (const u of [`${URL_SERVIDOR_RAMO}?t=${Date.now()}`, `${BASE_HUNT_DADOS}servidor.json`]) {
        try {
            const txt = await baixarTexto(u, 8000)
            const parsed = JSON.parse(txt)
            writeFileSync(pLocal, txt, 'utf8')
            return parsearServidor(parsed)
        } catch {
            /* tenta próximo */
        }
    }
    try {
        return existsSync(pLocal) ? parsearServidor(JSON.parse(readFileSync(pLocal, 'utf8'))) : null
    } catch {
        return null
    }
}

async function baixarJsonHunt(nome: string, forcar: boolean, opcional = false): Promise<any> {
    const destino = join(dirHunt(), nome)
    const existe = existsSync(destino)
    const idadeMs = existe ? Date.now() - (readFileSync(destino) && 0) : Infinity
    const precisa = forcar || !existe
    if (precisa) {
        try {
            const txt = await baixarTexto(`${BASE_HUNT_DADOS}${nome}`, 20_000)
            writeFileSync(destino, txt, 'utf8')
            return JSON.parse(txt)
        } catch (err) {
            if (!existe) {
                if (opcional) return null
                throw err
            }
        }
    }
    void idadeMs
    return existe ? JSON.parse(readFileSync(destino, 'utf8')) : null
}

function statusDe(c: ContextoHunt): HuntStatusMotor {
    return {
        pronto: true,
        versaoJogo: c.versaoJogo,
        versaoHunts: c.versaoHunts,
        totalHunts: c.hunts.length,
        servidor: c.servidor,
        bolas: c.bolas,
        bikes: BIKES_HUNT,
        regioes: c.regioes,
    }
}

async function iniciarHunt(forcar: boolean): Promise<HuntStatusMotor> {
    mkdirSync(dirHunt(), { recursive: true })
    const stCalc = await carregarMotorCalc(forcar)
    if (!stCalc.pronto) throw new Error(stCalc.erro || 'Motor da calculadora indisponível.')
    const calc = await obterContextoCalc()

    revImport++
    const [modsEntries, huntsRaw, ritmo, consts, medido, servidor] = await Promise.all([
        Promise.all(
            Object.entries(MODULOS_HUNT).map(async ([k, arq]) => {
                const url = `${pathToFileURL(join(calc.dirJogo, arq)).href}?vh=${revImport}`
                return [k, await importarEsm(url)] as const
            }),
        ),
        baixarJsonHunt('hunts.json', forcar, false),
        baixarJsonHunt('ritmo.json', forcar, false),
        baixarJsonHunt('constantes.json', forcar, false),
        baixarJsonHunt('ritmo-medido.json', forcar, true),
        lerServidorAoVivo(),
    ])

    if (medido?.mapas) ritmo.medido = { ...(ritmo.medido ?? {}), ...medido }
    const mod = Object.fromEntries(modsEntries)
    try {
        mod.pedras.aplicarLootDePedras([...calc.jogo.values()])
    } catch {
        /* ignora se já aplicado */
    }
    const hunts: any[] = huntsRaw?.hunts ?? []
    const chaves = mod.degrau.chavesEmHunt(hunts)
    const bolas: HuntBolaInfo[] = (consts?.bolas ?? []).map((b: any) => ({
        id: Number(b.id),
        chave: String(b.chave),
        nome: String(b.nome),
        catchRate: Number(b.catchRate) || 1,
        priceGold: b.priceGold != null ? Number(b.priceGold) : null,
    }))
    const regioes = [...new Set(hunts.map((h) => h.regiao).filter(Boolean))].sort() as string[]

    ctxHunt = {
        mod,
        especies: calc.jogo,
        gi: calc.gi,
        looktypeDe: calc.looktypeDe,
        versaoJogo: calc.versaoJogo,
        hunts,
        versaoHunts: huntsRaw?.versao ?? null,
        ritmo,
        consts,
        chaves,
        servidor,
        servidorLidoEm: Date.now(),
        bolas,
        regioes,
    }
    return statusDe(ctxHunt)
}

export function carregarMotorHunt(forcar = false): Promise<HuntStatusMotor> {
    if (!forcar && ctxHunt) {
        if (Date.now() - ctxHunt.servidorLidoEm > 10 * 60_000) {
            ctxHunt.servidorLidoEm = Date.now()
            void lerServidorAoVivo().then((s) => {
                if (ctxHunt && s) ctxHunt.servidor = s
            })
        }
        return Promise.resolve(statusDe(ctxHunt))
    }
    if (forcar) promessaHunt = null
    promessaHunt ??= iniciarHunt(forcar).catch((err) => {
        promessaHunt = null
        return {
            pronto: false,
            versaoJogo: null,
            versaoHunts: null,
            totalHunts: 0,
            servidor: null,
            bolas: [],
            bikes: BIKES_HUNT,
            regioes: [],
            erro: String(err?.message ?? err),
        }
    })
    return promessaHunt
}

// ------------------------------------------------------------------ Cálculos de Hunt (idênticos ao motor-hunt.js)

function criarEfetividade(c: ContextoHunt) {
    const tabela = c.consts.tabelaTipos ?? {}
    const f = c.consts.ampliacaoHunt ?? REGRAS.ampliacaoHunt
    const cache = new Map<string, number>()
    return (atq: string, d1?: string, d2?: string) => {
        const k = `${atq}|${d1}|${d2}`
        let v = cache.get(k)
        if (v === undefined) {
            v = amplificar(c.mod.tipos.efetividade(atq, d1, d2 ?? null, tabela), f)
            cache.set(k, v)
        }
        return v
    }
}

const fatorDaBike = (vel: number, cBike: number) => 1 - cBike + (cBike * 2) / (1 + Math.max(0, vel))

function tempoMorto(s: number, F: number, forma: { caminhada: number; piso: number; tau: number }) {
    const encurta = Math.max(0, forma.caminhada * s - forma.piso)
    return s - encurta * (1 - Math.exp(-F / forma.tau))
}

function bonusDoJogador(op: HuntOpcoes, c: ContextoHunt) {
    const itens: { nome: string; mult: number; pokemon?: boolean; treinador?: boolean }[] = []
    const add = (nome: string, mult: number, lados: { pokemon?: boolean; treinador?: boolean }) => {
        if (mult > 1.00001) itens.push({ nome, mult, ...lados })
    }
    const boostDe = (chave: string, padrao: number) => Number(c.consts.tiposBoost?.find((b: any) => b.chave === chave)?.mult) || padrao
    if (op.vip) add('VIP', REGRAS.vipMult, { pokemon: true, treinador: true })
    if (op.xpBoost) add('XP Boost', boostDe('xp', 1.5), { treinador: true })
    if (op.xpBoostPokemon) add('XP Boost Pokémon', boostDe('pokexp', 1.5), { pokemon: true })
    const posGuild = Math.floor(Number(op.guildPos) || 0)
    const tabelaGuild = c.mod.guildPremios?.BONUS_RANKING_GP ?? { 1: 10, 2: 9, 3: 8, 4: 7, 5: 6, 6: 5, 7: 4, 8: 3, 9: 2, resto: 1 }
    const guildPct = posGuild > 0 ? (tabelaGuild[posGuild] ?? tabelaGuild.resto ?? 1) : 0
    if (guildPct) add(`Ranking da guild (${posGuild >= 10 ? '10º+' : `${posGuild}º`})`, 1 + guildPct / 100, { pokemon: true, treinador: true })
    if (op.boostGuild) add('Boost da Guild', c.mod.guild.BOOST_GUILD_MULT ?? 1.1, { pokemon: true, treinador: true })
    if (op.twitch) add('Twitch', 1 + (c.consts.lives?.pctTwitch ?? 15) / 100, { pokemon: true, treinador: true })
    if (op.kick) add('Kick', 1 + (c.consts.lives?.pctKick ?? 15) / 100, { pokemon: true, treinador: true })
    const ev = op.usarEventoServidor ? c.servidor : null
    if (ev && ev.xpPokemonPct > 0) add('Evento do servidor', 1 + ev.xpPokemonPct / 100, { pokemon: true })
    if (ev && ev.xpTreinadorPct > 0) add('Evento do servidor (Treinador)', 1 + ev.xpTreinadorPct / 100, { treinador: true })
    const alvo = Number(op.atrasadosAlvo) || 0
    if (op.atrasados && (!alvo || alvo > (Number(op.treinador) || 0))) {
        const multAt = c.mod.atrasados.multAtrasadosNoNivel?.(Number(op.treinador) || 1) ?? c.mod.atrasados.ATRASADOS?.mult ?? 10
        add('Boost dos Atrasados', multAt, { pokemon: true, treinador: true })
    }
    if (op.sacrificio) add('Sacrifício', 1.2, { pokemon: true, treinador: true })
    const total = (lado: 'pokemon' | 'treinador') => itens.filter((i) => i[lado]).reduce((t, i) => t * i.mult, 1)
    const multLootBoost = op.lootBoost ? boostDe('loot', c.consts.lootBoostMult ?? 1.4) : 1
    const lootPct = (multLootBoost - 1) * 100 + guildPct + Math.max(0, Number(ev?.farmPct) || 0)
    return {
        pokemon: total('pokemon'),
        treinador: total('treinador'),
        itens: itens.map(({ nome, mult }) => ({ nome, mult })),
        lootPct,
        multLootBoost,
    }
}

function tempoDoMapa(h: any, c: ContextoHunt) {
    const r = c.ritmo
    const sim = r.simulador ?? {}
    const k = sim.paraMedido ?? 0.742
    const [kLo, kHi] = sim.faixaParaMedido ?? [k * 0.85, k * 1.08]
    const ru = sim.erro ?? 0.09
    const doSim = (m: string | null) => (m && sim.mapas?.[m] ? sim.mapas[m].s : null)
    const medidoDe = (mapa: string | null, via: string) => {
        const med = mapa ? r.medido?.mapas?.[mapa] : null
        if (!med || med.segmentos < REGRAS.minSegmentosMapa) return null
        const ruido = Math.min(0.25, Math.max(REGRAS.ruidoMapa, (2 * (med.ruido ?? 0)) / Math.sqrt(Math.max(1, med.blocos ?? med.segmentos / 20))))
        let s = med.s
        const sSim = doSim(mapa)
        if (med.sMinimo && sSim) s = Math.max(s, sSim * k)
        return { s, faixa: [s * (1 - ruido), s * (1 + ruido)] as [number, number], origem: 'medido', via, mapa, horas: med.horas ?? null, limite: !!med.sMinimo }
    }
    const proprio = medidoDe(r.medido?.hunts?.[h.slug], 'telemetria')
    if (proprio) return proprio
    const TIPO_MAPA: Record<string, string> = {
        normal: 'NORMAL', fogo: 'FIRE', agua: 'WATER', planta: 'GRASS', eletrico: 'ELECTRIC', gelo: 'ICE',
        lutador: 'FIGHTING', veneno: 'POISON', terra: 'GROUND', voador: 'FLYING', psiquico: 'PSYCHIC',
        inseto: 'BUG', pedra: 'ROCK', fantasma: 'GHOST', dragao: 'DRAGON', sombrio: 'DARK', aco: 'STEEL', fada: 'FAIRY',
    }
    const doNome = /^gerado_([a-z]+)_/.exec(r.medido?.hunts?.[h.slug] ?? '')?.[1]
    const trocado = sim.trocados?.[h.slug] ?? (doNome ? TIPO_MAPA[doNome] ?? null : null)
    const doTipo = trocado ? sim.faixasPorTipo?.[trocado] : null
    if (doTipo) return { s: doTipo.mediana * k, faixa: [doTipo.p10 * kLo * (1 - ru), doTipo.p90 * kHi * (1 + ru)] as [number, number], origem: 'simulador-tipo', via: 'tipo', mapa: null, horas: null, limite: false }
    const viaSim = medidoDe(r.medido?.huntsViaSimulador?.[h.slug], 'mapa do simulador')
    if (viaSim) return viaSim
    const mapaSim = r.medido?.hunts?.[h.slug] ?? sim.hunts?.[h.slug] ?? null
    const sSim = doSim(mapaSim)
    if (sSim) return { s: sSim * k, faixa: [sSim * kLo * (1 - ru), sSim * kHi * (1 + ru)] as [number, number], origem: 'simulador', via: 'sim', mapa: mapaSim, horas: null, limite: false }
    const f = r.medido?.faixa ?? { p10: 2.0, mediana: 2.44, p90: 2.83 }
    return { s: f.mediana, faixa: [f.p10, f.p90 * (1 + ru)] as [number, number], origem: 'estimado', via: 'mediana', mapa: null, horas: null, limite: false }
}

function segundosPorAbate(
    golpes: { d: number; ds: number[]; cdS: number }[],
    investida: { d: number; ds: number[]; cdS: number },
    gapS: number,
    hps: number[],
    mortoS: number,
) {
    const dDe = (x: { d: number; ds: number[] }, m: number) => (x.ds ? x.ds[m] : x.d)
    const pronto = golpes.map(() => 0)
    let proxInv = 0
    let t = 0
    let luta = 0
    for (let m = 0; m < hps.length; m++) {
        const hp = hps[m]
        const ordem = golpes
            .map((_, i) => i)
            .filter((i) => dDe(golpes[i], m) > 0)
            .sort((a, b) => dDe(golpes[b], m) - dDe(golpes[a], m))
        const dInv = dDe(investida, m)
        let feito = 0
        const ini = t
        let ultimo = t
        let ataques = 0
        while (feito < hp) {
            if (++ataques > REGRAS.maxAtaquesPorAbate) return { luta: Infinity }
            let i = -1
            for (const j of ordem) if (pronto[j] <= t) { i = j; break }
            if (i >= 0) {
                feito += dDe(golpes[i], m)
                pronto[i] = t + golpes[i].cdS
                ultimo = t
                t += gapS
            } else if (dInv > 0 && proxInv <= t) {
                feito += dInv
                proxInv = t + investida.cdS
                ultimo = t
                t += gapS
            } else {
                let prox = dInv > 0 ? proxInv : Infinity
                for (const j of ordem) if (pronto[j] < prox) prox = pronto[j]
                if (!Number.isFinite(prox)) return { luta: Infinity }
                t = Math.max(t, prox)
            }
        }
        luta += ultimo - ini
        t = ultimo + mortoS
    }
    return { luta: luta / hps.length }
}

function ameacaDoSelvagem(esp: any, nivel: number, pk: any, ef: any, c: ContextoHunt, mult: number, rand: number) {
    const st: any = {}
    for (const k of STATS) st[k] = (((esp[BASE_DE[k]] ?? 0) + 2 * REGRAS.ivSelvagemMedio) * nivel) / 100
    const tiposEsp = tiposDe(esp)
    const multDano = (c.consts.multDanoSelvagem ?? REGRAS.multDanoSelvagem) * mult
    const danos = (esp.attacks ?? [])
        .filter((a: any) => (a.learnLevel ?? 1) <= nivel)
        .map((a: any) => {
            const fisico = a.category !== 'SPECIAL'
            return dano(nivel, Math.max(REGRAS.poderMinimo, a.power), fisico ? st.atk : st.spAtk, fisico ? pk.stats.def : pk.stats.spDef, tiposEsp.includes(a.type), ef(a.type, pk.tipos[0], pk.tipos[1]), rand)
        })
    const [t1, t2] = tiposEsp
    const tInv = t2 && ef(t1, pk.tipos[0], pk.tipos[1]) === 0 ? t2 : t1
    const inv = dano(nivel, REGRAS.investidaPower, st.atk, pk.stats.def, true, ef(tInv, pk.tipos[0], pk.tipos[1]), rand)
    const media = danos.length ? (danos.reduce((s: number, x: number) => s + x, 0) / danos.length) * 0.92 + inv * 0.08 : inv
    return { dps: (media * multDano) / REGRAS.gapSelvagemS, hitMax: (Math.max(inv, ...danos) / rand) * multDano }
}

function chanceNoCorpo(esp: any, bola: HuntBolaInfo, c: ContextoHunt) {
    const k = { base: 0.0075, piso: 0.003, teto: 0.1, raridadeDiv: 17, precoSemPreco: 6.5e9, ...(c.consts.captura ?? {}) }
    if (bola.catchRate >= 255) return 1
    const fator = c.mod.degrau.fatorDeCaptura({
        tetoCaptura: esp.tetoCaptura ?? 100,
        peloDegrau: c.mod.degrau.capturaPeloDegrau(esp.pokeId, c.chaves),
        preco: esp.priceNpc > 0 ? esp.priceNpc : k.precoSemPreco,
        raridadeDiv: k.raridadeDiv,
        porDegrau: k.porDegrau ?? c.mod.degrau.FATOR_CAPTURA_DO_DEGRAU,
    })
    return Math.max(k.piso, Math.min(k.teto, k.base * (bola.catchRate / fator) * REGRAS.capturaNoCorpo))
}

const temShiny = (id: number, looks: any) => !looks || id in looks || (id >= 13000 && id % 1000 in looks)

function valorPorObjetivo(l: HuntLinha, obj: HuntObjetivo): number {
    if (l.inviavel) return -Infinity
    switch (obj) {
        case 'xpTreinador':
            return l.xpTreinadorH
        case 'coins':
            return l.coinsLiqH
        case 'cap':
            return l.capturasH
        case 'shiny':
            return l.shinyH
        case 'ovo':
            return l.fragOvoH
        default:
            return l.xpPokemonH
    }
}

export async function analisarHunts(pedido: HuntPedidoAnalise): Promise<HuntResultadoAnalise> {
    try {
        if (!ctxHunt) {
            const st = await carregarMotorHunt(false)
            if (!st.pronto || !ctxHunt) throw new Error(st.erro || 'Motor de hunts não carregado.')
        }
        const c = ctxHunt
        const op = pedido.op
        const esp = c.especies.get(Number(pedido.pk.speciesId))
        if (!esp) throw new Error('Espécie fora do catálogo do jogo.')
        const tipos = tiposDe(esp)
        const stats = c.gi.statsNoNivel(pedido.pk, esp, pedido.pk.level)
        if (!stats) throw new Error('Faltam os IVs do Pokémon.')

        const podio = op.podio ? Object.fromEntries(tipos.map((t) => [t, Number(op.podio)])) : null
        const buffPodio = podio ? c.mod.gi.buffGinasioDoPokemon(tipos, podio) : null
        const pk = {
            ...pedido.pk,
            level: Math.max(1, Math.round(Number(pedido.pk.level) || 1)),
            tipos,
            stats,
            multPodio: buffPodio ? 1 + buffPodio.pct / 100 : 1,
        }
        const bonus = bonusDoJogador(op, c)
        const tipoDoDia = op.tipoDoDia === 'auto' ? (c.servidor?.diaTipo ?? null) : op.tipoDoDia || null
        const escudo = !!tipoDoDia && !!op.escudo
        const bola = op.bolaId ? (c.bolas.find((b) => b.id === Number(op.bolaId)) ?? null) : null
        const bikeVel = BIKES_HUNT.find((b) => b.id === op.bike)?.vel ?? 1
        const ef = criarEfetividade(c)

        const comSpeed = (cd: number) => c.mod.cooldown.cooldownGolpeComSpeed(cd, esp.baseSpeed, pk.ivs?.speed)
        const golpesPk: any[] = (esp.attacks ?? [])
            .filter((a: any) => (a.learnLevel ?? 1) <= pk.level)
            .map((a: any) => ({ ...a, cooldownMs: comSpeed(a.cooldownMs) }))
        if (pk.tmElemental) {
            const z = c.mod.tm.golpeTmElemental(pk.tmElemental, !!pk.tmFisico)
            golpesPk.push({ ...z, cooldownMs: comSpeed(z.cooldownMs), zmove: true })
        }

        const t0 = performance.now()
        const forma = c.ritmo.medido?.forma ?? FORMA_PADRAO
        const cal = c.ritmo.calibracao ?? {}
        const rand = (c.mod.gi.VARIACAO_DANO_MIN + c.mod.gi.VARIACAO_DANO_MAX) / 2 || 0.925
        const sazonal = (a: string[], d: string[]) => (tipoDoDia ? c.mod.sazonal.multDanoSazonal(tipoDoDia, a, d) : 1)
        const noSelvagem = (ts: string[]) => (escudo ? [] : ts)
        const gapS = cdPeloIv(REGRAS.gapJogadorMs, pk.ivs?.speed) / 1000 + (cal.folgaS ?? REGRAS.folgaIntervaloS)
        const cdInvS = cdPeloIv(REGRAS.investidaCdMs, pk.ivs?.speed) / 1000
        const multHp = c.consts.multHpSelvagem ?? REGRAS.multHpSelvagem
        const aoe = !!pk.tmAoe
        const gAoe = aoe ? (cal.aoe?.ganho ?? 1.6) : 1
        const [gAoeLo, gAoeHi] = aoe ? (cal.aoe?.faixaGanho ?? [1.43, 1.85]) : [1, 1]
        const fatorBike = fatorDaBike(bikeVel, cal.bikeCaminhada ?? 0.35)
        const hpPk = Math.max(REGRAS.hpCombateMin, Math.round(pk.stats.hp * REGRAS.hpCombateMult))
        const xpDe = c.mod.atrasados.xpTotalDoNivel
        const nvTrein = op.treinador && op.treinador > 0 ? Math.floor(Number(op.treinador)) : null
        const proxMarco = nvTrein ? Math.ceil((nvTrein + 1) / 100) * 100 : null
        const twitchCap = op.twitch && op.liveCaptura
        const kickCap = op.kick && op.liveCaptura
        const shinyTaxa =
            (c.consts.chanceShiny ?? 1 / 24000) *
            (cal.shinyReal ?? 0.7) *
            (op.shinyLure ? (c.consts.shinyLureMult ?? 2) : 1) *
            (twitchCap ? 1.15 : 1) *
            (kickCap ? 1.15 : 1)

        const todas: HuntLinha[] = []

        for (const h of c.hunts) {
            const especiesHunt = (h.especies ?? [])
                .map((e: any) => ({ esp: c.especies.get(e.pokeId), pontos: Number(e.pontos) || 0 }))
                .filter((e: any) => e.esp && e.pontos > 0)
            const total = especiesHunt.reduce((s: number, e: any) => s + e.pontos, 0)
            if (!total) continue

            const nivel = Number(h.nivel) || 1
            const liberada = nvTrein == null || nvTrein >= nivel
            const ehMinha = !!op.minhaHunt && op.minhaHunt === h.slug

            // Filtro antecipado (sempre mantém a hunt atual do jogador para comparação)
            if (!ehMinha) {
                if (op.soLiberadas && !liberada) continue
                if (op.regiao && (h.regiao ?? '') !== op.regiao) continue
            }

            const mapa = tempoDoMapa(h, c)
            let ttk = 0
            let dps = 0
            let hitMax = 0
            let xpKill = 0
            let ouroKill = 0
            let efMedia = 0
            let captura = 0
            let shiny = 0
            let melhorGolpe: any = null
            let melhorDano = -1
            const pedras = new Map<string, number>()
            const lutas: any[] = []
            const alvos: { w: number; tiposAlvo: string[] }[] = []

            for (const { esp: eSelv, pontos } of especiesHunt) {
                const w = pontos / total
                const tiposAlvo = tiposDe(eSelv)
                const multEu = pk.multPodio * sazonal(pk.tipos, noSelvagem(tiposAlvo))
                const hps: number[] = []
                const defs: number[] = []
                const spDefs: number[] = []
                for (let k = 0; k < REGRAS.amostrasHp; k++) {
                    const ivHp = 1 + Math.floor((k * 32) / REGRAS.amostrasHp + 0.5)
                    hps.push(Math.max(REGRAS.hpCombateMin, Math.round(((((eSelv.baseHp ?? 0) + 2 * ivHp) * nivel) / 100) * REGRAS.hpCombateMult)) * multHp)
                    defs.push((((eSelv.baseDef ?? 0) + 2 * (1 + ((k * 13 + 3) % 32))) * nivel) / 100)
                    spDefs.push((((eSelv.baseSpDef ?? 0) + 2 * (1 + ((k * 23 + 11) % 32))) * nivel) / 100)
                }
                const media = (xs: number[]) => xs.reduce((acc, x) => acc + x, 0) / xs.length
                const golpes = golpesPk.map((g) => {
                    const fisico = g.category !== 'SPECIAL'
                    const stab = g.zmove || pk.tipos.includes(String(g.type).toUpperCase())
                    const ds = (fisico ? defs : spDefs).map(
                        (def) => multEu * dano(pk.level, Math.max(REGRAS.poderMinimo, g.power), fisico ? pk.stats.atk : pk.stats.spAtk, def, stab, ef(g.type, tiposAlvo[0], tiposAlvo[1]), rand),
                    )
                    return { d: media(ds), ds, cdS: g.cooldownMs / 1000, g }
                })
                for (const g of golpes) {
                    if (g.d * w > melhorDano) {
                        melhorDano = g.d * w
                        melhorGolpe = g.g
                    }
                }
                const [p1, p2] = pk.tipos
                const tInv = p2 && ef(p1, tiposAlvo[0], tiposAlvo[1]) === 0 ? p2 : p1
                const efInv = ef(tInv, tiposAlvo[0], tiposAlvo[1])
                const dsInv = defs.map((def) => multEu * dano(pk.level, REGRAS.investidaPower, pk.stats.atk, def, true, efInv, rand))
                const investida = { d: media(dsInv), ds: dsInv, cdS: cdInvS }
                const r = segundosPorAbate(golpes, investida, gapS, hps, mapa.s)
                if (!Number.isFinite(r.luta)) {
                    ttk = Infinity
                    break
                }
                ttk += w * r.luta
                lutas.push({ w, golpes, investida, hps })
                const am = ameacaDoSelvagem(eSelv, nivel, pk, ef, c, sazonal(noSelvagem(tiposAlvo), pk.tipos), rand)
                dps += w * am.dps
                hitMax = Math.max(hitMax, am.hitMax)
                xpKill += w * c.mod.recompensa.xpPorDerrota(h, nivel, eSelv)
                ouroKill += w * c.mod.recompensa.ouroPorDerrotaHunt(h, nivel, eSelv, bonus.lootPct)
                if (bola) {
                    const p = Math.min(
                        c.consts.captura?.teto ?? 0.1,
                        chanceNoCorpo(eSelv, bola, c) * (op.captureBoost ? (c.consts.captureBoostMult ?? 2) : 1) * (twitchCap ? 1.15 : 1) * (kickCap ? 1.15 : 1),
                    )
                    captura += w * p
                    if (temShiny(eSelv.pokeId, c.consts.shinyLooks)) shiny += w * p
                }
                for (const l of eSelv.loot ?? []) {
                    if (!(l.chance > 0)) continue
                    pedras.set(l.name, (pedras.get(l.name) || 0) + w * (l.chance / 100000) * ((l.minCount + l.maxCount) / 2 || 1))
                }
                alvos.push({ w, tiposAlvo })
            }

            for (const { w, tiposAlvo } of alvos) efMedia += w * (melhorGolpe ? ef(melhorGolpe.type, tiposAlvo[0], tiposAlvo[1]) : 1)

            const baseLinha = {
                slug: String(h.slug),
                nome: String(h.nome),
                nivel,
                regiao: h.regiao ?? null,
                especies: especiesHunt.map((e: any) => ({
                    id: Number(e.esp.pokeId),
                    nome: String(e.esp.name),
                    tipos: tiposDe(e.esp),
                    looktype: c.looktypeDe(Number(e.esp.pokeId)),
                    w: e.pontos / total,
                })),
                liberada,
                origem: mapa.origem,
                horasMedidas: mapa.horas ?? null,
                melhorGolpe: melhorGolpe ? { nome: String(melhorGolpe.name), tipo: String(melhorGolpe.type), zmove: !!melhorGolpe.zmove } : null,
                efetividade: Math.round(efMedia * 100) / 100,
            }

            const semLuta = mapa.s
            const piso = tempoMorto(mapa.s, Infinity, forma)
            if (Number.isFinite(ttk) && ttk > 0.02 && semLuta - piso > 0.02) {
                const noPiso = lutas.reduce((acc, l) => acc + l.w * segundosPorAbate(l.golpes, l.investida, gapS, l.hps, piso).luta, 0)
                if (Number.isFinite(noPiso)) {
                    const lutaCom = (m: number) => ttk + ((m - semLuta) * (noPiso - ttk)) / (piso - semLuta)
                    let lo = piso
                    let hi = semLuta
                    for (let i = 0; i < 30; i++) {
                        const m = (lo + hi) / 2
                        if (tempoMorto(mapa.s, lutaCom(m), forma) >= m) lo = m
                        else hi = m
                    }
                    ttk = lutaCom((lo + hi) / 2)
                }
            }

            if (!Number.isFinite(ttk)) {
                if (ehMinha) {
                    todas.push({
                        ...baseLinha,
                        inviavel: true,
                        motivo: 'Não mata: dano não passa a defesa',
                        aoe,
                        ttk: 0,
                        morto: 0,
                        porAbate: 0,
                        kph: 0,
                        kphFaixa: [0, 0],
                        mortesH: 0,
                        umHit: false,
                        hitPct: 0,
                        uptime: 0,
                        xpPokemonH: 0,
                        xpTreinadorH: 0,
                        coinsH: 0,
                        custoBolasH: 0,
                        coinsLiqH: 0,
                        capturaChance: 0,
                        capturasH: 0,
                        shinyH: 0,
                        horasPorShiny: null,
                        fragOvoH: 0,
                        fragBikeH: 0,
                        pedrasH: [],
                        horasProxMarco: null,
                        proxMarco,
                        notas: [],
                    })
                }
                continue
            }

            const porAbate = (s: number) => {
                const morto = tempoMorto(s * fatorBike, ttk, forma)
                return { t: morto + ttk, luta: ttk, morto }
            }
            const pa = porAbate(mapa.s)
            const classe = cal.unico?.kph
            const fK = (classe?.f ?? 1) * gAoe
            const kph = (3600 / pa.t) * fK
            const atacantes = 1 + Math.min(2, (cal.bando?.extra ?? 1) * (1 - Math.exp(-pa.luta / forma.tau)))
            const danoPorAbate = dps * pa.luta * atacantes
            const umHit = hitMax >= hpPk
            const abatesPorVida = op.pocao ? (umHit ? hpPk / hitMax : Infinity) : hpPk / Math.max(1e-6, danoPorAbate)
            const tempoMorte = REGRAS.respawnS + REGRAS.distMorteTiles * REGRAS.heroiSPorTile * fatorBike
            const vidaS = abatesPorVida * (3600 / kph)
            const semMorte = !Number.isFinite(abatesPorVida)
            const uptime = semMorte ? 1 : vidaS / (vidaS + tempoMorte)
            const mortesH = semMorte ? 0 : 3600 / (vidaS + tempoMorte)
            const kphEf = kph * uptime

            if (!ehMinha && op.semMortes && (umHit || mortesH > 0.05)) continue

            const kLo = (classe?.p10 ?? 1) * gAoeLo
            const kHi = (classe?.p90 ?? 1) * gAoeHi
            const kphFaixa: [number, number] = [
                (3600 / porAbate(mapa.faixa[1]).t) * uptime * Math.min(fK, kLo),
                (3600 / porAbate(mapa.faixa[0]).t) * uptime * Math.max(fK, kHi),
            ]
            const perdaMorte = (nv: number) =>
                mortesH > 0 && nv > 0 ? mortesH * ((c.consts.perdaXpMortePct ?? 10) / 100) * (xpDe(nv + 1) - xpDe(nv)) : 0
            const xpBaseH = kphEf * xpKill
            const xpPokemonH = Math.max(0, xpBaseH * bonus.pokemon - perdaMorte(pk.level))
            const xpTreinadorH = Math.max(0, xpBaseH * bonus.treinador - perdaMorte(nvTrein ?? 0))
            const coinsH = kphEf * ouroKill
            const bolasH = bola ? Math.min(kphEf, REGRAS.maxArremessosH) : 0
            const custoBolasH = bola ? bolasH * (Number(bola.priceGold) || 0) : 0
            const capturasH = bolasH * captura
            const shinyH = bolasH * shiny * shinyTaxa
            const multDrop = bonus.multLootBoost ?? 1
            const fragOvoH = kphEf * c.mod.ovo.chanceFragmentoOvoShiny({ ...h, area: h.regiao }) * multDrop
            const tier = h.regiao === 'outland' ? ((c.consts.outlandTiers ?? []).filter(([nv]: [number]) => (nvTrein ?? 0) >= nv).pop()?.[1] ?? 1) : 0
            const fragBikeH = kphEf * (c.consts.chanceFragmentoBike ?? 4e-6) * multDrop * tier
            const horasProxMarco = nvTrein && proxMarco && xpTreinadorH > 0 ? (xpDe(proxMarco) - xpDe(nvTrein)) / xpTreinadorH : null

            const notas: string[] = []
            if (aoe) notas.push(`TM AoE calibrada (×${gAoe.toFixed(2)})`)
            if (mapa.origem === 'medido') notas.push(mapa.horas ? `Ritmo medido em ${Math.round(mapa.horas)} h` : 'Ritmo medido no jogo')
            else notas.push('Ritmo estimado pelo simulador')

            todas.push({
                ...baseLinha,
                inviavel: false,
                aoe,
                ttk: aoe ? pa.luta / (cal.aoe?.alvos ?? 2.3) : pa.luta,
                morto: pa.morto,
                porAbate: 3600 / Math.max(1e-6, kphEf),
                kph: kphEf,
                kphFaixa,
                mortesH,
                umHit,
                hitPct: hitMax / hpPk,
                uptime,
                xpPokemonH,
                xpTreinadorH,
                coinsH,
                custoBolasH,
                coinsLiqH: coinsH - custoBolasH,
                capturaChance: captura,
                capturasH,
                shinyH,
                horasPorShiny: shinyH > 0 ? 1 / shinyH : null,
                fragOvoH,
                fragBikeH,
                pedrasH: [...pedras].map(([nome, porAb]) => ({ nome, h: kphEf * porAb * multDrop })).sort((a, b) => b.h - a.h).slice(0, 4),
                horasProxMarco,
                proxMarco,
                notas,
            })
        }

        const minhaHunt = op.minhaHunt ? (todas.find((x) => x.slug === op.minhaHunt) ?? null) : null
        const q = normalizarBusca(op.busca ?? '')
        const elegiveis = todas.filter((x) => {
            if (op.soLiberadas && !x.liberada) return false
            if (op.regiao && (x.regiao ?? '') !== op.regiao) return false
            if (op.semMortes && (x.umHit || x.mortesH > 0.05)) return false
            if (q) {
                const hitNome = normalizarBusca(x.nome).includes(q)
                const hitEsp = x.especies.some((e) => normalizarBusca(e.nome).includes(q))
                if (!hitNome && !hitEsp) return false
            }
            return true
        })

        elegiveis.sort((a, b) => valorPorObjetivo(b, op.objetivo) - valorPorObjetivo(a, op.objetivo))
        const melhor = elegiveis.find((x) => !x.inviavel && !x.umHit && x.mortesH <= 0.05) ?? elegiveis.find((x) => !x.inviavel) ?? null
        const limite = Math.max(20, Math.min(200, op.limite ?? 80))
        const obedece = !nvTrein || c.mod.obediencia.podeUsarPokemon(nvTrein, pk)

        return {
            obedece,
            nivelMaxObediencia: nvTrein ? nvTrein + c.mod.obediencia.FOLGA_NIVEL_POKEMON : null,
            bonus: { pokemon: bonus.pokemon, treinador: bonus.treinador, lootPct: bonus.lootPct, itens: bonus.itens },
            melhor,
            minhaHunt,
            totalFiltradas: elegiveis.length,
            linhas: elegiveis.slice(0, limite),
            ms: Math.round(performance.now() - t0),
        }
    } catch (err: any) {
        return {
            obedece: true,
            nivelMaxObediencia: null,
            bonus: { pokemon: 1, treinador: 1, lootPct: 0, itens: [] },
            melhor: null,
            minhaHunt: null,
            totalFiltradas: 0,
            linhas: [],
            ms: 0,
            erro: String(err?.message ?? err),
        }
    }
}
