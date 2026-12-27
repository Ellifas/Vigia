import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'
import type {
    CalcEntradaPk,
    CalcEspecieResumo,
    CalcFichaLida,
    CalcFormaSimulada,
    CalcGolpeResumo,
    CalcPedidoComparacao,
    CalcPrecoModelo,
    CalcResultadoComparacao,
    CalcSimulacao,
    CalcStatusMotor,
    StatsSeis,
} from '../shared/types'
import { pastaDados } from './store'

// Motor oficial da Calculadora do pokepocketferramentas rodando no processo principal do Vigia:
// baixa e cacheia os módulos .mjs e catálogos oficiais do jogo, meta-pvp.json e o modelo público
// de preços (modelo/preco-mercado.json + cambio/cambio.json + cruzamento Brião para shinies).

const BASE_SITE = 'https://iampiscis.github.io/pokepocketferramentas/calculadora/'
const BASE_JOGO = `${BASE_SITE}jogo/`
const URL_MODELO_RAMO = 'https://raw.githubusercontent.com/iampiscis/pokepocketferramentas/modelo/preco-mercado.json'
const URL_CAMBIO_RAMO = 'https://raw.githubusercontent.com/iampiscis/pokepocketferramentas/cambio/cambio.json'
const ORIGEM_BRIAO = 'https://briaoale.github.io/tools/'
const ARQUIVOS_BRIAO = ['catalogo/especies.js', 'catalogo/pve-power.js', 'motor/market-bonuses.js', 'motor/pve-pricing.js', 'js/nota.js', 'js/central.js']

const CATALOGOS = ['creatures', 'creatures-novos', 'creatures-outland-novos', 'creatures-formas', 'creatures-audit-overrides'] as const

const MODULOS_MAP: Record<string, string> = {
    gi: 'ginasios.mjs',
    ramificadas: 'evolucoes-ramificadas.mjs',
    evolucoes: 'evolucoes-cruzadas.mjs',
    megas: 'megas.mjs',
    outland: 'outland.mjs',
    planilhas: 'golpes-planilhas.mjs',
    especiais: 'golpes-especiais.mjs',
    baseOutland: 'herdar-base-outland.mjs',
    golpesOrre: 'herdar-golpes-orre.mjs',
    ajustes: 'ajustes-especie-espelho.mjs',
    teto: 'teto-captura.mjs',
    linhagem: 'linhagem-nota.mjs',
    nota: 'nota-pokemon.mjs',
    formas: 'formas.mjs',
    mistico: 'mistico.mjs',
    tabuleiro: 'pvp-tabuleiro.mjs',
}

// Reserva: os .mjs transitivos conhecidos (a lista certa vem do versao.json do site).
const MODULOS_ARQUIVOS = [
    'ajustes-especie-espelho.mjs', 'bestiario.mjs', 'bicicletas.mjs', 'boost-atrasados.mjs',
    'captura-degrau.mjs', 'casas.mjs', 'chocadeira.mjs', 'cooldown-golpes.mjs',
    'desmoralizado.mjs', 'dia-sazonal.mjs', 'escala-hunt-level.mjs', 'evolucoes-cruzadas.mjs',
    'evolucoes-ramificadas.mjs', 'formas.mjs', 'fuso-brasilia.mjs', 'ginasios.mjs',
    'golpes-especiais.mjs', 'golpes-planilhas.mjs', 'guild-boost.mjs', 'guild-premios.mjs',
    'herdar-base-outland.mjs', 'herdar-golpes-orre.mjs', 'linhagem-nota.mjs', 'loot-pedras.mjs',
    'megas.mjs', 'mistico.mjs', 'nota-pokemon.mjs', 'outland-sprite-dex.mjs',
    'outland.mjs', 'ovo-shiny.mjs', 'pedras-evolucao.mjs', 'pokedex.mjs',
    'pokemon-nivel-treinador.mjs', 'prey.mjs', 'pvp-tabuleiro.mjs', 'recompensa-hunt.mjs',
    'refino-stats.mjs', 'sell-value.mjs', 'spawns-filtro.mjs', 'sprite-jogo.mjs',
    'teto-captura.mjs', 'tipo-efetividade.mjs', 'tm-elemental.mjs',
]

const STATS: (keyof StatsSeis)[] = ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed']
const BASE_DE: Record<keyof StatsSeis, string> = {
    hp: 'baseHp',
    atk: 'baseAtk',
    def: 'baseDef',
    spAtk: 'baseSpAtk',
    spDef: 'baseSpDef',
    speed: 'baseSpeed',
}
const TIPOS = [
    'NORMAL', 'FIRE', 'WATER', 'GRASS', 'ELECTRIC', 'ICE', 'FIGHTING', 'POISON', 'GROUND',
    'FLYING', 'PSYCHIC', 'BUG', 'ROCK', 'GHOST', 'DRAGON', 'DARK', 'STEEL', 'FAIRY',
]

const TABELA: Record<string, Record<string, number>> = {
    NORMAL: { ROCK: 0.5, GHOST: 0, STEEL: 0.5 },
    FIRE: { FIRE: 0.5, WATER: 0.5, GRASS: 2, ICE: 2, BUG: 2, ROCK: 0.5, DRAGON: 0.5, STEEL: 2 },
    WATER: { FIRE: 2, WATER: 0.5, GRASS: 0.5, GROUND: 2, ROCK: 2, DRAGON: 0.5 },
    ELECTRIC: { WATER: 2, ELECTRIC: 0.5, GRASS: 0.5, GROUND: 0, FLYING: 2, DRAGON: 0.5 },
    GRASS: { FIRE: 0.5, WATER: 2, GRASS: 0.5, POISON: 0.5, GROUND: 2, FLYING: 0.5, BUG: 0.5, ROCK: 2, DRAGON: 0.5, STEEL: 0.5 },
    ICE: { FIRE: 0.5, WATER: 0.5, GRASS: 2, ICE: 0.5, GROUND: 2, FLYING: 2, DRAGON: 2, STEEL: 0.5 },
    FIGHTING: { NORMAL: 2, ICE: 2, POISON: 0.5, FLYING: 0.5, PSYCHIC: 0.5, BUG: 0.5, ROCK: 2, GHOST: 0, DARK: 2, STEEL: 2, FAIRY: 0.5 },
    POISON: { GRASS: 2, POISON: 0.5, GROUND: 0.5, ROCK: 0.5, GHOST: 0.5, STEEL: 0, FAIRY: 2 },
    GROUND: { FIRE: 2, ELECTRIC: 2, GRASS: 0.5, POISON: 2, FLYING: 0, BUG: 0.5, ROCK: 2, STEEL: 2 },
    FLYING: { ELECTRIC: 0.5, GRASS: 2, FIGHTING: 2, BUG: 2, ROCK: 0.5, STEEL: 0.5 },
    PSYCHIC: { FIGHTING: 2, POISON: 2, PSYCHIC: 0.5, DARK: 0, STEEL: 0.5 },
    BUG: { FIRE: 0.5, GRASS: 2, FIGHTING: 0.5, POISON: 0.5, FLYING: 0.5, PSYCHIC: 2, GHOST: 0.5, DARK: 2, STEEL: 0.5, FAIRY: 0.5 },
    ROCK: { FIRE: 2, ICE: 2, FIGHTING: 0.5, GROUND: 0.5, FLYING: 2, BUG: 2, STEEL: 0.5 },
    GHOST: { NORMAL: 0, PSYCHIC: 2, GHOST: 2, DARK: 0.5 },
    DRAGON: { DRAGON: 2, STEEL: 0.5, FAIRY: 0 },
    DARK: { FIGHTING: 0.5, PSYCHIC: 2, GHOST: 2, DARK: 0.5, FAIRY: 0.5 },
    STEEL: { FIRE: 0.5, WATER: 0.5, ELECTRIC: 0.5, ICE: 2, ROCK: 2, STEEL: 0.5, FAIRY: 2 },
    FAIRY: { FIRE: 0.5, FIGHTING: 2, POISON: 0.5, DRAGON: 2, DARK: 2, STEEL: 0.5 },
}
const AMPLIACAO: Record<number, number> = { 4: 5.5, 2: 2.5, 1: 1, 0.5: 0.33, 0.25: 0.17, 0: 0 }
const INICIO_MS = 1250
const RECARGA_GLOBAL_MS = 1000
const INVESTIDA = { power: 45, cooldownMs: 2000 }
const Z_MOVE = { power: 1800, cooldownMs: 60000 }
const VIDA_TABULEIRO = 1.5
const NIVEL_INDICADOR = 100
const NIVEL_REFERENCIA = 2000
const ESCALA_SCORE = { pvp: [10, 25000] as const, pve: [15, 39000] as const }
const CURVA_SCORE = 1.8
const LOOK_NORMAL = 60000
const LOOK_SHINY = 70000

const importarEsm = new Function('u', 'return import(u)') as (u: string) => Promise<any>
const dirCache = () => join(pastaDados(), 'calc-cache')
const dirJogo = () => join(dirCache(), 'jogo')

const normalizarTexto = (t: unknown) =>
    String(t ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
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

function carregarUmd<T = any>(codigo: string): T {
    const mod = { exports: {} as any }
    const sandbox = {
        module: mod,
        exports: mod.exports,
        globalThis: {} as any,
        console,
        Math,
        Number,
        String,
        Array,
        Object,
        Map,
        Set,
        WeakMap,
        JSON,
        Date,
        RegExp,
        Error,
        isFinite,
        isNaN,
    }
    vm.runInNewContext(codigo, sandbox)
    return mod.exports as T
}

function sha12(texto: string): string {
    return createHash('sha256').update(texto.replace(/\r\n/g, '\n')).digest('hex').slice(0, 12)
}

interface ContextoMotor {
    gi: any
    m: Record<string, any>
    jogo: Map<number, any>
    indicador: Map<number, any>
    porNome: Map<string, any>
    meta: any
    sprites: any
    versao: any
    formaPorId: Map<number, any>
    lista: CalcEspecieResumo[]
    entradaApi: any
    precoApi: any
    hashPrevisor: string
    hashEntrada: string
}

let ctx: ContextoMotor | null = null
let promessaCarga: Promise<CalcStatusMotor> | null = null
let modeloPrecoCache: { em: number; pub: any } | null = null
let cambioCache: { em: number; taxa: number | null } | null = null
let briaoCache: { em: number; central: any; pvePricing: any; precos: any; linhas: any } | null = null
const cacheScore = new Map<string, any>()
let revisaoImport = 0

function modulosDoSite(versao: any): string[] | null {
    const lista = Array.isArray(versao?.modulos)
        ? versao.modulos.filter((f: unknown): f is string => typeof f === 'string' && /^[\w.-]+\.mjs$/.test(f))
        : []
    return lista.length ? lista : null
}

async function sincronizarArquivos(forcar: boolean) {
    mkdirSync(dirJogo(), { recursive: true })
    const arqVersao = join(dirJogo(), 'versao.json')
    const versaoLocal = existsSync(arqVersao) ? JSON.parse(readFileSync(arqVersao, 'utf8')) : null
    let versaoRemota: any = null
    try {
        versaoRemota = JSON.parse(await baixarTexto(`${BASE_JOGO}versao.json`, 10_000))
    } catch {
        if (!versaoLocal) throw new Error('Sem internet e sem cache local da calculadora.')
    }
    const ref = versaoRemota ?? versaoLocal
    const hashesLocais: Record<string, string> = versaoLocal?.arquivos ?? {}
    const hashesNovos: Record<string, string> = ref?.arquivos ?? {}
    const versaoNova = !!versaoRemota && versaoRemota.atualizadoEm !== versaoLocal?.atualizadoEm

    let falhou = false
    const baixarSePreciso = async (url: string, destino: string, nomeHash?: string, opcional = false) => {
        const existe = existsSync(destino)
        // Arquivo sem hash no versao.json (meta-pvp, modelo de preço): baixa de novo quando o site publica versão nova.
        const mudou = nomeHash
            ? hashesNovos[nomeHash] && hashesLocais[nomeHash] !== hashesNovos[nomeHash]
            : versaoNova
        if (!forcar && existe && !mudou) return
        try {
            const txt = await baixarTexto(url, 20_000)
            writeFileSync(destino, txt, 'utf8')
        } catch (e) {
            falhou = true
            if (existe || opcional) return
            throw e
        }
    }

    // Baixa os módulos .mjs e catálogos em lotes para não sobrecarregar conexões.
    // A lista de módulos vem do versao.json do site: o jogo ganha e perde módulos a cada atualização
    // (em 22/12 entraram hoenn-numero-antigo e economia-hoenn, e saiu herdar-golpes-orre).
    // A lista fixa fica só como reserva, caso o versao.json não traga a dele.
    const modulos = modulosDoSite(ref) ?? MODULOS_ARQUIVOS
    const fila: [string, string, string | undefined, boolean][] = [
        ...modulos.map((f): [string, string, string, boolean] => [`${BASE_JOGO}${f}`, join(dirJogo(), f), f, false]),
        ...CATALOGOS.map((c): [string, string, string, boolean] => [`${BASE_JOGO}${c}.json`, join(dirJogo(), `${c}.json`), `${c}.json`, c !== 'creatures']),
        [`${BASE_JOGO}sprites.json`, join(dirJogo(), 'sprites.json'), 'sprites.json', true],
        [`${BASE_SITE}meta-pvp.json`, join(dirCache(), 'meta-pvp.json'), undefined, false],
        [`${BASE_SITE}preco-mercado.js`, join(dirCache(), 'preco-mercado.js'), undefined, false],
        [`${BASE_SITE}preco-mercado-entrada.js`, join(dirCache(), 'preco-mercado-entrada.js'), undefined, false],
        [`${BASE_SITE}preco-mercado.json`, join(dirCache(), 'preco-mercado.json'), undefined, true],
    ]

    const CONCORRENCIA = 8
    for (let i = 0; i < fila.length; i += CONCORRENCIA) {
        await Promise.all(fila.slice(i, i + CONCORRENCIA).map(([u, d, h, op]) => baixarSePreciso(u, d, h, op)))
    }
    // Só grava a versão nova depois de baixar tudo: se algo falhou, a próxima abertura tenta de novo.
    if (versaoRemota && !falhou) writeFileSync(arqVersao, JSON.stringify(versaoRemota, null, 1))
    return ref
}

function temSprite(sprites: any, lt: number | null) {
    return lt != null && !!sprites?.looks?.[lt]
}

function shinyDe(sprites: any, looktype: number | null, padrao: number | null): number | null {
    const lt = sprites?.shiny?.[looktype ?? -1] ?? padrao ?? (looktype != null && sprites?.looks?.[looktype + 10000] ? looktype + 10000 : null)
    if (lt == null) return null
    return !sprites || temSprite(sprites, lt) ? lt : null
}

function looksDe(m: Record<string, any>, formaPorId: Map<number, any>, sprites: any, esp: any) {
    const id = Number(esp.pokeId)
    const meta = m.megas.megaPorPokeId(id)
    if (meta) {
        const looktype = m.megas.looktypeDaMega(meta)
        return { looktype, lookShiny: m.megas.megaTemShiny(meta) ? shinyDe(sprites, looktype, m.megas.looktypeShinyDaMega(meta)) : null, mega: true }
    }
    const forma = formaPorId.get(id)
    const looktype: number | null = forma?.looktype ?? (temSprite(sprites, LOOK_NORMAL + id) ? LOOK_NORMAL + id : esp.looktype ?? null)
    if (forma) return { looktype, lookShiny: shinyDe(sprites, looktype, forma.looktypeShiny), mega: false }
    if (m.outland.isOutlandPokeId(id)) return { looktype, lookShiny: shinyDe(sprites, looktype, null), mega: false }
    const dex = id <= 1025 || id >= 3000 ? id : id % 1000
    return { looktype, lookShiny: shinyDe(sprites, looktype, LOOK_SHINY + dex), mega: false }
}

function resumoDe(c: ContextoMotor, esp: any): CalcEspecieResumo {
    return {
        speciesId: Number(esp.pokeId),
        nome: String(esp.name),
        tipos: [esp.type1, esp.type2].filter(Boolean),
        ...looksDe(c.m, c.formaPorId, c.sprites, esp),
    }
}

async function iniciar(forcar: boolean): Promise<CalcStatusMotor> {
    const versao = await sincronizarArquivos(forcar)
    revisaoImport++
    // Módulo que o site não publica mais (ex.: herdar-golpes-orre) fica de fora: o motor já o trata como opcional.
    const doSite = modulosDoSite(versao)
    const modsEntries = await Promise.all(
        Object.entries(MODULOS_MAP).map(async ([k, arq]) => {
            if (doSite ? !doSite.includes(arq) : !existsSync(join(dirJogo(), arq))) return [k, {}] as const
            const url = `${pathToFileURL(join(dirJogo(), arq)).href}?v=${revisaoImport}`
            return [k, await importarEsm(url)] as const
        }),
    )
    const m = Object.fromEntries(modsEntries)

    const textosCat = CATALOGOS.map((c) => {
        const p = join(dirJogo(), `${c}.json`)
        return existsSync(p) ? readFileSync(p, 'utf8') : null
    })
    if (!textosCat[0]) throw new Error('Catálogo creatures.json ausente.')

    const codPrevisor = readFileSync(join(dirCache(), 'preco-mercado.js'), 'utf8')
    const codEntrada = readFileSync(join(dirCache(), 'preco-mercado-entrada.js'), 'utf8')
    const precoApi = carregarUmd(codPrevisor)
    const entradaApi = carregarUmd(codEntrada)

    const fontes = () => Object.fromEntries(CATALOGOS.map((c, i) => [c, textosCat[i] ? JSON.parse(textosCat[i]!) : null]))
    const base = entradaApi.contexto(m, fontes)
    const meta = JSON.parse(readFileSync(join(dirCache(), 'meta-pvp.json'), 'utf8'))
    const pSprites = join(dirJogo(), 'sprites.json')
    const sprites = existsSync(pSprites) ? JSON.parse(readFileSync(pSprites, 'utf8')) : null
    const formaPorId = new Map<number, any>((m.formas?.FORMAS ?? []).map((f: any) => [Number(f.pokeId), f]))

    const novo: ContextoMotor = {
        ...base,
        meta,
        sprites,
        versao,
        formaPorId,
        lista: [],
        entradaApi,
        precoApi,
        hashPrevisor: sha12(codPrevisor),
        hashEntrada: sha12(codEntrada),
    }
    novo.lista = [...novo.jogo.values()]
        .filter((e: any) => e?.name)
        .map((e: any) => resumoDe(novo, e))
        .sort((a, b) => a.speciesId - b.speciesId)

    ctx = novo
    cacheScore.clear()
    if (forcar) {
        modeloPrecoCache = null
        cambioCache = null
    }
    return {
        pronto: true,
        versaoJogo: versao?.versaoJogo ?? null,
        atualizadoEm: versao?.atualizadoEm ?? null,
        especies: novo.lista.length,
    }
}

export function carregarMotorCalc(forcar = false): Promise<CalcStatusMotor> {
    if (!forcar && ctx) {
        return Promise.resolve({
            pronto: true,
            versaoJogo: ctx.versao?.versaoJogo ?? null,
            atualizadoEm: ctx.versao?.atualizadoEm ?? null,
            especies: ctx.lista.length,
        })
    }
    if (forcar) promessaCarga = null
    promessaCarga ??= iniciar(forcar).catch((err) => {
        promessaCarga = null
        return { pronto: false, versaoJogo: null, atualizadoEm: null, especies: 0, erro: String(err?.message ?? err) }
    })
    return promessaCarga
}

async function exigirCtx(): Promise<ContextoMotor> {
    if (ctx) return ctx
    const st = await carregarMotorCalc(false)
    if (!ctx) throw new Error(st.erro || 'Motor da calculadora não carregado.')
    return ctx
}

// ------------------------------------------------------------------ Score PvP / PvE (idêntico ao motor.js)

const tiposDe = (esp: any): string[] => [...new Set([esp?.type1, esp?.type2].filter(Boolean).map((t: any) => String(t).toUpperCase()))]

function efetividade(tipoGolpe: string, tiposDefensor: string[]) {
    const linha = TABELA[String(tipoGolpe).toUpperCase()] ?? {}
    let v = 1
    for (const t of tiposDefensor) v *= linha[t] ?? 1
    return AMPLIACAO[v] ?? v
}

function golpesPvp(esp: any, nivel: number, tm: { tipo?: string; fisico?: boolean; aoe?: boolean } | null) {
    const gs = (esp?.attacks ?? [])
        .filter((g: any) => (g.learnLevel ?? 1) <= nivel && (g.power ?? 0) > 0)
        .map((g: any) => ({
            power: g.power,
            cd: Math.max(400, g.cooldownMs ?? 2000),
            especial: g.category === 'SPECIAL',
            tipo: String(g.type).toUpperCase(),
            aoe: false,
        }))
    if (tm?.tipo) gs.push({ power: Z_MOVE.power, cd: Z_MOVE.cooldownMs, especial: !tm.fisico, tipo: String(tm.tipo).toUpperCase(), aoe: !!tm.aoe })
    return gs
}

function ataqueEfetivo(meta: any, st: StatsSeis, esp: any, nivel: number, tm: { tipo?: string; fisico?: boolean; aoe?: boolean } | null) {
    const tipos = tiposDe(esp)
    const gs = golpesPvp(esp, nivel, tm)
    const k = ((2 * nivel) / 5 + 2) / 50
    const valor = gs.map((g: any) => k * g.power * (g.especial ? st.spAtk : st.atk) * (tipos.includes(g.tipo) ? 1.5 : 1) * (g.aoe ? meta.aoe : 1))
    const casts = gs.map(() => 0)
    const pronto = gs.map(() => INICIO_MS)
    let livre = INICIO_MS
    let investidaPronta = INICIO_MS
    let investidas = 0
    for (let t = INICIO_MS; t < meta.T * 1000; t += 250) {
        if (t < livre) continue
        let b = -1
        for (let i = 0; i < gs.length; i++) if (pronto[i] <= t && (b < 0 || valor[i] > valor[b])) b = i
        if (b >= 0) {
            casts[b]++
            pronto[b] = t + gs[b].cd
            livre = t + RECARGA_GLOBAL_MS
        } else if (investidaPronta <= t) {
            investidas++
            investidaPronta = t + INVESTIDA.cooldownMs
            livre = t + RECARGA_GLOBAL_MS
        }
    }
    let total = investidas * k * INVESTIDA.power * st.atk * meta.defInv
    gs.forEach((g: any, i: number) => {
        total += casts[i] * valor[i] * (meta.def[g.tipo]?.[g.especial ? 1 : 0] ?? 0)
    })
    return total
}

function resistenciaEfetiva(meta: any, st: StatsSeis, hpCombate: number, esp: any) {
    const tipos = tiposDe(esp)
    let recebido = meta.invInc / Math.max(1, st.def)
    for (const t of TIPOS) {
        const e = efetividade(t, tipos)
        if (e) recebido += e * (meta.inc[t][0] / Math.max(1, st.def) + meta.inc[t][1] / Math.max(1, st.spDef))
    }
    return (hpCombate * VIDA_TABULEIRO) / Math.max(1e-9, recebido)
}

function melhorForcaPvp(c: ContextoMotor, pk: any, esp: any, nivel: number) {
    const { gi, meta } = c
    const st = gi.statsNoNivel({ ...pk, speciesId: esp.pokeId, level: nivel }, esp, nivel)
    if (!st) return null
    let melhor: any = null
    for (const tipo of tiposDe(esp).length ? tiposDe(esp) : ['NORMAL']) {
        for (const fisico of [true, false]) {
            const ataque = ataqueEfetivo(meta, st, esp, nivel, { tipo, fisico, aoe: false }) / meta.mO
            const resistencia = resistenciaEfetiva(meta, st, gi.hpDeCombateGinasio(st.hp), esp) / meta.mR
            const forca = ataque + resistencia
            if (!melhor || forca > melhor.forca) melhor = { forca, ataque, resistencia, tm: tipo, fisico }
        }
    }
    return melhor
}

function scorePoder(v: number, tipo: 'pvp' | 'pve'): number | null {
    if (!(Number(v) > 0)) return null
    const [lo, hi] = ESCALA_SCORE[tipo]
    const x = Math.max(0, Math.min(1, (Math.log10(v) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo))))
    return Math.round(1000 * x ** CURVA_SCORE)
}

function scoreDe(c: ContextoMotor, p: any) {
    const chave = JSON.stringify([p.speciesId, p.potencia, p.quality, p.shiny, STATS.map((k) => p.ivs[k])])
    if (!cacheScore.has(chave)) {
        if (cacheScore.size > 3000) cacheScore.clear()
        let r: any = null
        try {
            const { gi, indicador: especies, m, meta, entradaApi: E } = c
            const esp = especies.get(Number(p.speciesId))
            if (esp && p.ivs) {
                const formas = E.formasAlcancaveis(esp, especies, m)
                const melhorEm = (nivel: number, pvp: boolean) => {
                    let best: any = null
                    for (const f of formas) {
                        const v = E.poderPadrao(gi, p, f, nivel, pvp)
                        if (!best || v > best.v) best = { v, nome: f.name, speciesId: f.pokeId }
                    }
                    return best
                }
                const paraNv100 = (x: any, nivel: number) => ({
                    ...x,
                    v: Math.round((x.v * E.escalaDoNivel(NIVEL_INDICADOR)) / E.escalaDoNivel(nivel)),
                })
                const refPvp = gi.nivelNoGinasio(NIVEL_REFERENCIA)
                let efetivo: any = null
                for (const f of formas) {
                    const v = melhorForcaPvp(c, E.pokemonBase(p), f, refPvp)
                    if (v && (!efetivo || v.forca > efetivo.forca)) efetivo = { ...v, nome: f.name, speciesId: f.pokeId }
                }
                const pvp = efetivo
                    ? {
                        v: Math.max(1, Math.round(Math.exp(meta.escala[0] + meta.escala[1] * Math.log(efetivo.forca)))),
                        nome: efetivo.nome,
                        ataque: efetivo.ataque,
                        resistencia: efetivo.resistencia,
                    }
                    : paraNv100(melhorEm(refPvp, true), refPvp)
                const pve = paraNv100(melhorEm(NIVEL_REFERENCIA, false), NIVEL_REFERENCIA)
                r = { pvp, pve }
            }
        } catch {
            r = null
        }
        cacheScore.set(chave, r)
    }
    const r = cacheScore.get(chave)
    if (!r) return { pvp: null, pve: null, formaPvp: null, formaPve: null, ataque: null, resistencia: null, pveNv100: null }
    return {
        pvp: scorePoder(r.pvp.v, 'pvp'),
        pve: scorePoder(r.pve.v, 'pve'),
        formaPvp: r.pvp.nome ?? null,
        formaPve: r.pve.nome ?? null,
        ataque: r.pvp.ataque ?? null,
        resistencia: r.pvp.resistencia ?? null,
        pveNv100: r.pve.v ?? null,
    }
}

function resumirGolpe(g: any): CalcGolpeResumo | null {
    if (!g) return null
    return {
        nome: g.name || g.nome || (g.tmElemental ? 'Z-Move' : null),
        power: g.power ?? null,
        tipo: g.type ?? null,
        categoria: g.category ?? null,
        cdMs: g.cooldownMs ?? null,
        zmove: !!g.tmElemental,
    }
}

function simularInterno(c: ContextoMotor, pk: CalcEntradaPk): CalcSimulacao {
    const { gi, m, entradaApi: E } = c
    const p = E.normalizar(pk)
    const esp = c.jogo.get(p.speciesId)
    if (!esp) throw new Error('Espécie desconhecida')

    const nivelPvp = gi.nivelNoGinasio(p.level)
    const stats = gi.statsNoNivel(p, esp, p.level)
    const statsPvp = gi.statsNoNivel(p, esp, nivelPvp)
    const g = gi.melhorGolpeDoGinasio(esp, nivelPvp, statsPvp, p.tmElemental || null, !!p.tmFisico, { pvp: true })
    const nota = m.nota.notaDePokemon(p, esp)
    const resEsp = resumoDe(c, esp)

    // Todas as formas alcançáveis (evoluções + Megas) simuladas no mesmo nível.
    const espInd = c.indicador.get(p.speciesId)
    const alcancaveis: any[] = espInd ? E.formasAlcancaveis(espInd, c.indicador, m) : [esp]
    const formas: CalcFormaSimulada[] = alcancaveis.map((fi: any) => {
        const fj = c.jogo.get(fi.pokeId) ?? fi
        const pf = { ...p, speciesId: fj.pokeId }
        const stF = gi.statsNoNivel(pf, fj, p.level)
        const stPvpF = gi.statsNoNivel(pf, fj, nivelPvp)
        const gf = gi.melhorGolpeDoGinasio(fj, nivelPvp, stPvpF, pf.tmElemental || null, !!pf.tmFisico, { pvp: true })
        const nf = m.nota.notaDePokemon(pf, fj)
        return {
            ...resumoDe(c, fj),
            stats: stF,
            statsPvp: stPvpF,
            pvp: gi.poderNoGinasio(pf, fj),
            pve: gi.poderNoNivel(pf, fj, p.level),
            nota: Number.isFinite(nf) ? Number(nf) : null,
            poder: m.nota.poderDePokemon(pf, fj),
            alcance: m.tabuleiro?.alcanceDaEspecie?.(fj) ?? 1,
            golpe: resumirGolpe(gf),
        }
    })

    return {
        ...resEsp,
        lendario: !!m.mistico?.ehLendarioOuMitico?.(p.speciesId),
        base: Object.fromEntries(STATS.map((k) => [k, Number(esp[BASE_DE[k]]) || 0])) as unknown as StatsSeis,
        stats,
        statsPvp,
        nivelPvp,
        pvp: gi.poderNoGinasio(p, esp),
        pve: gi.poderNoNivel(p, esp, p.level),
        nota: Number.isFinite(nota) ? Number(nota) : null,
        poder: m.nota.poderDePokemon(p, esp),
        alcance: m.tabuleiro?.alcanceDaEspecie?.(esp) ?? 1,
        golpe: resumirGolpe(g),
        score: scoreDe(c, p),
        formas,
    }
}

export async function listarEspeciesCalc(): Promise<CalcEspecieResumo[]> {
    const c = await exigirCtx()
    return c.lista
}

export async function simularCalc(pk: CalcEntradaPk): Promise<CalcSimulacao> {
    try {
        const c = await exigirCtx()
        return simularInterno(c, pk)
    } catch (err: any) {
        return {
            speciesId: pk.speciesId,
            nome: '',
            tipos: [],
            looktype: null,
            lookShiny: null,
            mega: false,
            lendario: false,
            base: { hp: 0, atk: 0, def: 0, spAtk: 0, spDef: 0, speed: 0 },
            stats: { hp: 0, atk: 0, def: 0, spAtk: 0, spDef: 0, speed: 0 },
            statsPvp: { hp: 0, atk: 0, def: 0, spAtk: 0, spDef: 0, speed: 0 },
            nivelPvp: 1,
            pvp: 0,
            pve: 0,
            nota: null,
            poder: 0,
            alcance: 1,
            golpe: null,
            score: { pvp: null, pve: null, formaPvp: null, formaPve: null, ataque: null, resistencia: null, pveNv100: null },
            formas: [],
            erro: String(err?.message ?? err),
        }
    }
}

// ------------------------------------------------------------------ Leitor de ficha (idêntico ao leitor-ficha.js)

const STATS_RE: [keyof StatsSeis, RegExp][] = [
    ['hp', /^HP$/],
    ['atk', /^ATK$/],
    ['def', /^DEF$/],
    ['spAtk', /^SP\.?\s*ATK$/],
    ['spDef', /^SP\.?\s*DEF$/],
    ['speed', /^(SPD|SPEED|SPE|VEL)$/],
]

const CAMPOS_FICHA: [string, RegExp][] = [
    ['especie', /^(especie|species)$/],
    ['shiny', /^shiny$/],
    ['nivel', /^(nivel|level)$/],
    ['potencia', /^(potencia|potency)$/],
    ['qualidade', /^(qualidade|quality|calidad)$/],
    ['nota', /^(nota da calculadora|calculator score|nota de la calculadora|nota)$/],
    ['zmove', /^z-?move$/],
    ['categoria', /^(categoria|category)$/],
    ['aoe', /^(tm aoe|aoe tm)$/],
]

const lerNumFicha = (t: unknown): number | null => {
    const m = /^[-+]?\d[\d,]*(\.\d+)?/.exec(String(t ?? '').trim())
    if (!m) return null
    const v = Number(m[0].replace(/,/g, ''))
    return Number.isFinite(v) ? v : null
}

const lerDecFicha = (t: unknown, max: number): number | null => {
    const v = lerNumFicha(t)
    if (v == null || v <= max) return v
    const m = /(\d+)[.,](\d+)/.exec(String(t ?? ''))
    const d = m ? Number(`${m[1]}.${m[2]}`) : null
    return d != null && d <= max ? d : null
}

export async function lerFichaCalc(texto: string): Promise<CalcFichaLida | null> {
    const c = await exigirCtx()
    const bruto = String(texto ?? '')
    if (!bruto.trim()) return null

    const linhas = bruto.replace(/\r/g, '').split('\n')
    const v: Record<string, string> = {}
    for (const l of linhas) {
        const limpa = l.replace(/\*\*|__/g, '').replace(/[\u200b-\u200d\ufeff]/g, '')
        const m = /^\s*(?:[-*•·◦▪‣–—+>]\s*|\d{1,2}[.)]\s+)?([^:：|]{2,40}?)\s*[:：]\s*(.+?)\s*$/.exec(limpa)
        if (!m) continue
        const rot = normalizarTexto(m[1])
        const campo = CAMPOS_FICHA.find(([, re]) => re.test(rot))?.[0]
        if (campo && v[campo] == null) v[campo] = m[2]
    }

    const ivs: Partial<StatsSeis> = {}
    const refino: StatsSeis = { hp: 0, atk: 0, def: 0, spAtk: 0, spDef: 0, speed: 0 }

    // Lê a tabela Markdown oficial ("Copiar p/ ChatGPT")
    const celulas = (l: string) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((x) => x.trim())
    for (let i = 0; i < linhas.length; i++) {
        if (!/^\s*\|/.test(linhas[i]) || !/^\s*\|?\s*:?-{3,}/.test(linhas[i + 1] || '')) continue
        const col = celulas(linhas[i]).map(normalizarTexto)
        const iIv = col.findIndex((x) => /^iv\b/.test(x))
        const iBase = col.findIndex((x) => /^base\b|\bbase$|species base/.test(x))
        const iRef = col.findIndex((x) => /^(refino|refine|refinado)\b/.test(x))
        if (iIv < 0 && iRef < 0) continue
        for (let j = i + 2; j < linhas.length && /^\s*\|/.test(linhas[j]); j++) {
            const cells = celulas(linhas[j])
            const rot = String(cells[0] || '').toUpperCase().replace(/\*/g, '').trim()
            const stat = STATS_RE.find(([, re]) => re.test(rot))?.[0]
            if (!stat) continue
            if (iIv >= 0) {
                const val = lerNumFicha(cells[iIv])
                if (val != null) ivs[stat] = val
            }
            if (iRef >= 0) {
                const val = lerNumFicha(String(cells[iRef]).replace(/^\+/, ''))
                if (val != null) refino[stat] = stat === 'speed' ? 0 : val
            } else if (iBase >= 0) {
                const m = /\+\s*(\d[\d,]*)/.exec(String(cells[iBase]))
                if (m) refino[stat] = stat === 'speed' ? 0 : lerNumFicha(m[1]) ?? 0
            }
        }
        break
    }

    if (!v.especie && !Object.keys(ivs).length) return null

    let nome: string | null = null
    if (v.especie) {
        const m = /^(.+?)(?:\s*\(#(\d+)\))?(?:\s+[—–-]\s+([A-Z/\s]+))?$/.exec(v.especie.trim())
        nome = (m?.[1] || v.especie).replace(/✨/g, '').trim() || null
    }

    let esp: any = null
    const idMatch = /\(#(\d+)\)/.exec(bruto)
    if (idMatch) {
        const e = c.jogo.get(Number(idMatch[1]))
        if (e && (!nome || normalizarTexto(e.name) === normalizarTexto(nome))) esp = e
    }
    if (!esp && nome) {
        const limpo = normalizarTexto(nome.replace(/\s*\(.*\)\s*$/, ''))
        esp = c.porNome.get(limpo) ?? c.porNome.get(limpo.replace(/^shiny /, '')) ?? null
    }

    const pot = /P\s*([1-5])\b/i.exec(v.potencia || '')
    const tipoZ = /Z-?Move\s+([A-Z]+)/.exec(v.zmove || '')
    const fisico = /^(fisico|physical)\b/.test(normalizarTexto(v.categoria || ''))
    const sim = /^(sim|yes|si)\b/

    return {
        speciesId: esp ? Number(esp.pokeId) : null,
        nome: esp?.name ?? nome,
        level: lerNumFicha(v.nivel),
        potencia: pot ? Number(pot[1]) : null,
        quality: lerDecFicha(v.qualidade, 3),
        nota: lerDecFicha(v.nota, 10),
        shiny: sim.test(normalizarTexto(v.shiny || '')) || /✨/.test(v.especie || ''),
        ivs,
        refino,
        tmElemental: tipoZ && TIPOS.includes(tipoZ[1]) ? tipoZ[1] : null,
        tmFisico: tipoZ ? fisico : false,
        tmAoe: sim.test(normalizarTexto(v.aoe || '')),
    }
}

// ------------------------------------------------------------------ Modelo público de preços + câmbio + Brião

async function obterModeloPreco(c: ContextoMotor) {
    if (modeloPrecoCache && Date.now() - modeloPrecoCache.em < 10 * 60_000) return modeloPrecoCache.pub
    const casado = (pub: any) =>
        !!pub &&
        pub.formato === c.precoApi.FORMATO &&
        (!pub.versaoPrevisor || pub.versaoPrevisor === c.hashPrevisor) &&
        (!pub.versaoEntrada || pub.versaoEntrada === c.hashEntrada)

    let pub: any = null
    try {
        const ramo = JSON.parse(await baixarTexto(URL_MODELO_RAMO, 15_000))
        if (casado(ramo)) pub = ramo
    } catch {
        /* usa cópia local */
    }
    if (!pub) {
        const pLocal = join(dirCache(), 'preco-mercado.json')
        if (existsSync(pLocal)) {
            const local = JSON.parse(readFileSync(pLocal, 'utf8'))
            if (local?.formato === c.precoApi.FORMATO) pub = local
        }
    }
    if (!pub) throw new Error('Modelo de preço indisponível no momento.')
    modeloPrecoCache = { em: Date.now(), pub }
    return pub
}

async function obterCambio(): Promise<number | null> {
    if (cambioCache && Date.now() - cambioCache.em < 10 * 60_000) return cambioCache.taxa
    try {
        const j = JSON.parse(await baixarTexto(URL_CAMBIO_RAMO, 8000))
        const taxa = Number(j?.taxa)
        const em = Number(j?.em)
        const ok = taxa > 0 && em > 0 && Date.now() - em < 36 * 3_600_000 ? taxa : null
        cambioCache = { em: Date.now(), taxa: ok }
        return ok
    } catch {
        return cambioCache?.taxa ?? null
    }
}

async function precoBriaoShiny(pk: CalcEntradaPk): Promise<number | null> {
    try {
        if (!briaoCache || Date.now() - briaoCache.em > 30 * 60_000) {
            const [codigos, precosTxt] = await Promise.all([
                Promise.all(ARQUIVOS_BRIAO.map((a) => baixarTexto(`${ORIGEM_BRIAO}${a}`, 10_000))),
                baixarTexto(`${ORIGEM_BRIAO}precos.json`, 10_000),
            ])
            const sb: any = { console, Math, Number, String, Array, Object, Map, Set, JSON, Date, RegExp, Error, isFinite, isNaN }
            sb.self = sb
            sb.window = sb
            sb.globalThis = sb
            vm.createContext(sb)
            for (const cod of codigos) vm.runInContext(cod, sb)
            const precos = JSON.parse(precosTxt)
            const central = sb.PokeIdleCentral.create(sb)
            briaoCache = {
                em: Date.now(),
                central,
                pvePricing: sb.PokeIdlePvePricing,
                precos,
                linhas: sb.PokeIdleCentral.linhas(precos),
            }
        }
        const { central, pvePricing, precos, linhas } = briaoCache
        const esp = central.species.get(Number(pk.speciesId))
        if (!esp || !pk.ivs) return null
        const refino = pk.refino
            ? Object.fromEntries(STATS.filter((k) => Number(pk.refino?.[k]) > 0).map((k) => [k, Number(pk.refino?.[k])]))
            : {}
        const ficha = {
            nome: esp.n,
            level: Number(pk.level),
            potencia: Number(pk.potencia) || 1,
            quality: Number(pk.quality) || 1,
            nota: Number.isFinite(pk.nota) ? pk.nota : null,
            shiny: true,
            ivs: pk.ivs,
            refinoActual: refino,
            tmElemental: pk.tmElemental || null,
            tmAoe: pk.tmAoe === true,
        }
        const r = pvePricing.priceSheet(central, ficha, {
            rows: linhas,
            itemPrices: precos.itens,
            currentItems: {},
            now: Date.parse(precos.geradoEm),
            ...(Number.isFinite(precos.correcao?.bias) ? { bias: precos.correcao.bias } : {}),
            ...(precos.correcao ? { correcao: precos.correcao } : {}),
        })
        return r?.available && r.median > 0 ? Number(r.median) : null
    } catch {
        return null
    }
}

export async function precoCalc(pk: CalcEntradaPk): Promise<CalcPrecoModelo> {
    try {
        const c = await exigirCtx()
        const pub = await obterModeloPreco(c)
        if (!c.entradaApi.especieDe(c, pk)) {
            return { gemas: null, coins: null, confianca: null, vendas: 0, cambio: null, erro: 'Espécie desconhecida.' }
        }
        const briao = pk.shiny ? await precoBriaoShiny(pk) : null
        const g = c.entradaApi.prever(c.precoApi, pub, c, briao ? { ...pk, briao } : pk, 'orb')
        const o = c.entradaApi.prever(c.precoApi, pub, c, pk, 'gold')
        const faixa = (r: any) => (r ? { rapido: r.p20, justo: r.p50, esperar: r.p80, confianca: r.confianca ?? null } : null)
        return {
            gemas: faixa(g),
            coins: faixa(o),
            confianca: g?.confianca ?? o?.confianca ?? null,
            vendas: g?.grupo ?? o?.grupo ?? 0,
            cambio: await obterCambio(),
            atualizadoEm: pub.dadosAte ?? null,
            versaoModelo: pub.versaoModelo ?? null,
            briao: !!g?.briao,
        }
    } catch (err: any) {
        return { gemas: null, coins: null, confianca: null, vendas: 0, cambio: null, erro: String(err?.message ?? err) }
    }
}

// ------------------------------------------------------------------ Comparador Nv. 2000 + Mega + Duelo 1v1

function escolherFormaComparacao(
    c: ContextoMotor,
    pk: CalcEntradaPk,
    nivel: number,
    aplicarMega: boolean,
    formaForcada?: number | null,
) {
    const { gi, m, entradaApi: E } = c
    const espInd = c.indicador.get(Number(pk.speciesId))
    const formasRaw: any[] = espInd ? E.formasAlcancaveis(espInd, c.indicador, m) : [c.jogo.get(Number(pk.speciesId))].filter(Boolean)
    const formasResumo = formasRaw.map((f) => resumoDe(c, c.jogo.get(f.pokeId) ?? f))

    if (formaForcada && formasResumo.some((f) => f.speciesId === formaForcada)) {
        return { speciesId: formaForcada, formas: formasResumo }
    }

    let escolhido = Number(pk.speciesId)
    if (aplicarMega && formasResumo.length > 1) {
        // Prioriza a forma Mega de maior Poder PvP no nível alvo (se não tiver Mega, mantém a própria espécie).
        const megas = formasResumo.filter((f) => f.mega)
        if (megas.length > 0) {
            let melhorPvp = -1
            for (const mg of megas) {
                const esp = c.jogo.get(mg.speciesId)
                if (!esp) continue
                const v = gi.poderNoGinasio(E.normalizar({ ...pk, speciesId: mg.speciesId, level: nivel }), esp)
                if (v > melhorPvp) {
                    melhorPvp = v
                    escolhido = mg.speciesId
                }
            }
        }
    }
    return { speciesId: escolhido, formas: formasResumo }
}

export async function compararCalc(pedido: CalcPedidoComparacao): Promise<CalcResultadoComparacao> {
    const c = await exigirCtx()
    const nivel = Math.max(1, Math.min(10000, Math.round(Number(pedido.nivel) || 2000)))
    const escA = escolherFormaComparacao(c, pedido.a, nivel, pedido.aplicarMega, pedido.formaIdA)
    const escB = escolherFormaComparacao(c, pedido.b, nivel, pedido.aplicarMega, pedido.formaIdB)

    const pkA: CalcEntradaPk = { ...pedido.a, speciesId: escA.speciesId, level: nivel }
    const pkB: CalcEntradaPk = { ...pedido.b, speciesId: escB.speciesId, level: nivel }
    const simA = simularInterno(c, pkA)
    const simB = simularInterno(c, pkB)

    let duelo: CalcResultadoComparacao['duelo'] = null
    try {
        const espA = c.jogo.get(pkA.speciesId)
        const espB = c.jogo.get(pkB.speciesId)
        const d = c.gi.compararDuelo1v1(c.entradaApi.normalizar(pkA), espA, c.entradaApi.normalizar(pkB), espB, { tabelaTipos: TABELA })
        if (d) {
            duelo = {
                pctA: d.pctA,
                pctB: d.pctB,
                poderA: d.poderA,
                poderB: d.poderB,
                favorito: d.favorito,
                empate: !!d.empate,
                efA: d.a?.ef,
                efB: d.b?.ef,
                golpeA: d.a?.golpe?.name ?? d.a?.golpe?.nome ?? null,
                golpeB: d.b?.golpe?.name ?? d.b?.golpe?.nome ?? null,
            }
        }
    } catch {
        duelo = null
    }

    return {
        nivel,
        nivelPvp: c.gi.nivelNoGinasio(nivel),
        a: simA,
        b: simB,
        formasA: escA.formas,
        formasB: escB.formas,
        duelo,
    }

}
/** Expõe o catálogo oficial do jogo e o diretório de cache para o motor de Hunts. */
export async function obterContextoCalc() {
    const c = await exigirCtx()
    return {
        jogo: c.jogo,
        gi: c.gi,
        dirJogo: dirJogo(),
        versaoJogo: c.versao?.versaoJogo ?? null,
        looktypeDe: (id: number) => {
            const esp = c.jogo.get(id)
            return esp ? resumoDe(c, esp).looktype : null
        },
    }
}
