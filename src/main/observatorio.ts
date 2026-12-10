import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { liquidoAposTaxa } from '@shared/calculadora'
import type {
  AlvoAvaliacao,
  AvaliacaoMercado,
  ComparavelMercado,
  EspecieObservada,
  EstadoContaHunt,
  MeuPokemon,
  MoedaMercado,
  PedidoHistoricoMercado,
  ResultadoBuscaHistorico,
  ResumoMoeda,
} from '@shared/types'
import { gravarJson, pastaDados } from './store'

export type { MeuPokemon }

// Observatório do mercado: guarda tudo o que as suas contas veem no mercado do jogo (vitrine, espécies,
// favoritos, leilão, histórico de vendas), os seus próprios pokémons e o estado da conta para Hunts.

export interface Anuncio {
  chave: string // origem:id
  origem: 'anuncio' | 'venda'
  aba: string
  id: number
  vistoEm: number
  quando?: number
  nome: string
  speciesId?: number
  shiny: boolean
  preco: number
  moeda: string // 'orb' (gemas) | 'gold'
  qtd: number
  tipo: string // pokemon | item
  estado?: string
  vendedor?: string
  level?: number
  nota?: number
  quality?: number
  potencia?: number
  ivTotal?: number
  ivs?: Record<string, number>
  refinoTotal?: number
  tmElemental?: string | null
  tmAoe?: boolean
  poder?: number
  favoritos?: number
}

const arq = () => join(pastaDados(), 'mercado-observado.json')
const arqMeus = () => join(pastaDados(), 'meus-pokemons.json')
const arqExemplo = () => join(pastaDados(), 'mercado-exemplos.json')
const arqContasHunt = () => join(pastaDados(), 'contas-hunt.json')
const DIAS = 30
const MAX = 15_000

function ler<T>(a: string, padrao: T): T {
  try {
    return existsSync(a) ? JSON.parse(readFileSync(a, 'utf8')) : padrao
  } catch {
    return padrao
  }
}

const num = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v)
    ? v
    : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))
      ? Number(v)
      : undefined

const normalizar = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()

let anuncios: Record<string, Anuncio> | null = null
let meus: Record<string, MeuPokemon[]> | null = null
let contasHunt: Record<string, EstadoContaHunt> | null = null
let medias: { em: number; dias: number; itens: unknown } | null = null
let exemplos: Record<string, unknown> | null = null
let sujo = false

const todos = () => (anuncios ??= ler<Record<string, Anuncio>>(arq(), {}))
const meusPorConta = () => (meus ??= ler<Record<string, MeuPokemon[]>>(arqMeus(), {}))
const contasHuntMapa = () => (contasHunt ??= ler<Record<string, EstadoContaHunt>>(arqContasHunt(), {}))

function ficha(f: any) {
  if (!f || typeof f !== 'object') return {}
  const ivs = f.ivs && typeof f.ivs === 'object' ? f.ivs : undefined
  return {
    id: num(f.id) ?? num(f.pid) ?? num(f.uid),
    nome: String(f.apelido ? `${f.nome}` : (f.nome ?? (f.speciesId ? `#${f.speciesId}` : '?'))),
    speciesId: num(f.speciesId),
    looktype: num(f.looktype) ?? num(f.sprite),
    shiny: !!f.shiny,
    level: num(f.level),
    nota: num(f.nota),
    quality: num(f.quality),
    potencia: num(f.potencia),
    ivTotal: num(f.ivTotal) ?? (ivs ? Object.values(ivs).reduce((s: number, v) => s + (Number(v) || 0), 0) : undefined),
    ivs,
    refinoTotal: num(f.refinoTotal),
    tmElemental: f.tmElemental ?? null,
    tmAoe: !!f.tmAoe,
    poder: num(f.poder),
  }
}

/** Mensagem "market" ou "market.historicoGlobal". Retorna true quando grava novos registros. */
function lerMarket(msg: any): boolean {
  const aba = String(msg.aba ?? (msg.t === 'market.historicoGlobal' ? 'historicoGlobal' : '?'))
  const linhas: any[] = Array.isArray(msg.linhas)
    ? msg.linhas
    : Array.isArray(msg.vendas)
      ? msg.vendas
      : Array.isArray(msg.registros)
        ? msg.registros
        : Array.isArray(msg.historico)
          ? msg.historico
          : Array.isArray(msg.itens)
            ? msg.itens
            : []
  if (aba === 'medias') {
    medias = { em: Date.now(), dias: Number(msg.dias) || 7, itens: msg.medias ?? {} }
    sujo = true
    return false
  }
  if (!linhas.length) return false
  exemplos ??= ler<Record<string, unknown>>(arqExemplo(), {})
  if (!exemplos[aba]) {
    exemplos[aba] = linhas[0]
    gravarJson(arqExemplo(), exemplos)
  }
  const venda = aba.startsWith('historico') || msg.t === 'market.historicoGlobal'
  const agora = Date.now()
  let salvou = 0
  for (const r of linhas) {
    if (!r || typeof r !== 'object') continue
    const preco = num(r.preco) ?? num(r.valor) ?? num(r.precoUnit)
    const id = num(r.id) ?? num(r.anuncioId) ?? num(r.vendaId)
    if (preco === undefined || id === undefined) continue
    const f = ficha(r.ficha ?? r.pokemon ?? r.pk)
    const origem: Anuncio['origem'] = venda || r.estado === 'vendido' || r.comprador ? 'venda' : 'anuncio'
    const chave = `${origem}:${id}`
    todos()[chave] = {
      ...todos()[chave],
      chave,
      origem,
      aba,
      id,
      vistoEm: agora,
      quando: num(r.vendidoEm) ?? num(r.compradoEm) ?? num(r.em) ?? num(r.quando) ?? num(r.criadoEm),
      nome: f.nome ?? String(r.nome ?? r.itemNome ?? (r.itemId ? `item #${r.itemId}` : '?')),
      speciesId: f.speciesId ?? num(r.speciesId),
      shiny: f.shiny ?? !!r.shiny,
      preco,
      moeda: String(r.moeda ?? 'orb'),
      qtd: num(r.qtd) ?? 1,
      tipo: String(r.tipo ?? (r.ficha || r.pokemon || r.pk || r.speciesId ? 'pokemon' : 'item')),
      estado: r.estado,
      vendedor: r.vendedor,
      level: f.level ?? num(r.level),
      nota: f.nota ?? num(r.nota),
      quality: f.quality ?? num(r.quality),
      potencia: f.potencia ?? num(r.potencia),
      ivTotal: f.ivTotal,
      ivs: f.ivs,
      refinoTotal: f.refinoTotal,
      tmElemental: f.tmElemental,
      tmAoe: f.tmAoe,
      poder: f.poder,
      favoritos: num(r.favoritos),
    }
    sujo = true
    salvou++
  }
  return salvou > 0
}

/** "welcome": lista completa dos pokémons da conta + estado do treinador/boosts para a aba Hunts. */
function lerWelcome(conta: string, msg: any) {
  const eu = msg?.estado?.eu ?? msg?.eu ?? msg?.estado
  const pks: any[] = Array.isArray(eu?.pokemons) ? eu.pokemons : []
  if (pks.length) {
    meusPorConta()[conta] = pks.map((p) => {
      const f = ficha(p)
      return {
        conta,
        id: f.id,
        nome: f.nome ?? '?',
        speciesId: f.speciesId,
        looktype: f.looktype,
        shiny: f.shiny ?? false,
        level: f.level,
        nota: f.nota,
        quality: f.quality,
        potencia: f.potencia,
        ivTotal: f.ivTotal,
        ivs: f.ivs,
        refinoTotal: f.refinoTotal,
        tmElemental: f.tmElemental,
        tmAoe: f.tmAoe,
        poder: f.poder,
      }
    })
    gravarJson(arqMeus(), meusPorConta())
  }

  if (eu && typeof eu === 'object') {
    const agora = Date.now()
    const ativo = (v: unknown) => v === true || (typeof v === 'number' && v > agora)
    const boosts = eu.boosts && typeof eu.boosts === 'object' ? eu.boosts : {}
    const bikeRaw = String(eu.bike ?? eu.bicicleta?.raridade ?? eu.bicicleta ?? '').toLowerCase()
    const bike = /lend|legend/.test(bikeRaw)
      ? 'lendaria'
      : /mit|myth/.test(bikeRaw)
        ? 'mitica'
        : /rar/.test(bikeRaw)
          ? 'rara'
          : /incom|uncom/.test(bikeRaw)
            ? 'incomum'
            : /comum|common/.test(bikeRaw)
              ? 'comum'
              : undefined
    const equipe = Array.isArray(eu.equipe) ? eu.equipe : Array.isArray(eu.team) ? eu.team : []
    // O jogo manda o pokémon em uso como eu.activeId. Sem ele, não chuta o primeiro da lista (costuma ser o inicial).
    const ativoId =
      num(eu.activeId) ??
      num(eu.activePokemonId) ??
      num(eu.pokemonAtivoId) ??
      num(eu.ativoId) ??
      num(equipe[0]?.id ?? equipe[0])
    const huntRaw = eu.huntSlug ?? eu.hunt?.slug ?? (typeof eu.hunt === 'string' ? eu.hunt : undefined) ?? eu.mapa ?? eu.area
    contasHuntMapa()[conta] = {
      conta,
      nivelTreinador: num(eu.level) ?? num(eu.trainerLevel) ?? num(eu.nivel),
      pokemonAtivoId: ativoId,
      huntAtual: typeof huntRaw === 'string' && huntRaw.trim() ? huntRaw.trim() : undefined,
      vip: ativo(eu.vip) || ativo(eu.vipAte) || ativo(eu.vipUntil),
      bike,
      xpBoost: ativo(eu.xpBoost) || ativo(boosts.xp) || ativo(boosts.xpAte),
      xpBoostPokemon: ativo(eu.xpBoostPokemon) || ativo(boosts.pokexp) || ativo(boosts.pokexpAte),
      lootBoost: ativo(eu.lootBoost) || ativo(boosts.loot) || ativo(boosts.lootAte),
      captureBoost: ativo(eu.captureBoost) || ativo(boosts.capture) || ativo(boosts.captura),
      shinyLure: ativo(eu.shinyLure) || ativo(boosts.shinyLure) || ativo(boosts.lure),
      sacrificio: ativo(eu.sacrificio) || ativo(boosts.sacrificio),
      boostGuild: ativo(eu.boostGuild) || ativo(eu.guild?.boostAte) || ativo(boosts.guild),
      guildPos: num(eu.guildPos) ?? num(eu.guild?.pos) ?? num(eu.guild?.ranking),
      twitch: ativo(eu.twitchBonus) || ativo(boosts.twitch),
      kick: ativo(eu.kickBonus) || ativo(boosts.kick),
      atrasadosAlvo: num(eu.atrasados?.alvo) ?? num(boosts.atrasados?.alvo),
      atualizadoEm: agora,
    }
    gravarJson(arqContasHunt(), contasHuntMapa())
  }
}

export const TIPOS_DO_OBSERVATORIO = new Set(['market', 'market.historicoGlobal', 'welcome'])

/** "estado" chega o tempo todo e é grande: só interessa quando traz a troca do pokémon em uso. */
export const estadoComTrocaDePokemon = (t: string, dados: string) => t === 'estado' && dados.includes('"activeId"')

/** Trocou o pokémon em uso depois do login: a aba Hunts acompanha. */
function lerTrocaDePokemon(conta: string, msg: any) {
  const e = msg?.estado
  const id = num(e?.activeId) ?? num(e?.eu?.activeId)
  const atual = contasHuntMapa()[conta]
  if (!id || !atual || atual.pokemonAtivoId === id) return
  atual.pokemonAtivoId = id
  atual.atualizadoEm = Date.now()
  gravarJson(arqContasHunt(), contasHuntMapa())
}

/** Processa mensagens relevantes; retorna true se entrou dado novo de mercado. */
export function observar(conta: string, msg: any): boolean {
  if (msg?.t === 'market' || msg?.t === 'market.historicoGlobal') return lerMarket(msg)
  if (msg?.t === 'welcome') lerWelcome(conta, msg)
  if (msg?.t === 'estado') lerTrocaDePokemon(conta, msg)
  return false
}

/** A cada minuto. */
export function salvarObservatorio() {
  if (!sujo) return
  sujo = false
  const limite = Date.now() - DIAS * 86_400_000
  const lista = Object.values(todos())
    .filter((a) => a.vistoEm >= limite)
    .sort((a, b) => b.vistoEm - a.vistoEm)
    .slice(0, MAX)
  anuncios = Object.fromEntries(lista.map((a) => [a.chave, a]))
  gravarJson(arq(), anuncios)
}

export const observados = () => Object.values(todos())
export const meusPokemons = () => Object.values(meusPorConta()).flat()
export const contasHuntObservadas = (): EstadoContaHunt[] => Object.values(contasHuntMapa())
export const mediasDeItens = () => medias

// ------------------------------------------------------------------ Consulta automática do histórico via WebSocket

const CACHE_BUSCA_MS = 5 * 60_000
const FREIO_GLOBAL_MS = 3000 // entre quaisquer dois pedidos ao jogo
const FREIO_MESMA_ESPECIE_MS = 30_000 // a mesma espécie, mesmo forçando
const ultimasBuscas = new Map<string, number>()
let ultimoEnvioGlobal = 0

export interface ContaWsDisponivel {
  nome: string
  enviarWs: (payload: Record<string, unknown>) => Promise<boolean>
}

export async function solicitarHistoricoMercado(
  alvo: PedidoHistoricoMercado,
  contasOk: ContaWsDisponivel[],
): Promise<ResultadoBuscaHistorico> {
  const chave = `${alvo.speciesId ?? normalizar(alvo.nome ?? '')}:${alvo.shiny ? 1 : 0}`
  const agora = Date.now()

  // Freio mínimo até no botão "buscar agora" (forcar): clicar várias vezes não vira uma rajada de pedidos ao jogo.
  {
    const ultima = ultimasBuscas.get(chave) ?? 0
    if (agora - ultima < FREIO_MESMA_ESPECIE_MS) {
      return { ok: true, status: 'cache', mensagem: `Já pedi o histórico dessa espécie há ${Math.round((agora - ultima) / 1000)} s; os preços chegam sozinhos.` }
    }
    if (agora - ultimoEnvioGlobal < FREIO_GLOBAL_MS) {
      return { ok: true, status: 'cache', mensagem: 'Espere alguns segundos entre uma busca e outra.' }
    }
  }
  if (!alvo.forcar) {
    const ultima = ultimasBuscas.get(chave) ?? 0
    if (agora - ultima < CACHE_BUSCA_MS) {
      return { ok: true, status: 'cache', mensagem: 'Histórico consultado recentemente (cache de 5 min).' }
    }
  }

  if (!contasOk.length) {
    return {
      ok: false,
      status: 'sem-conta',
      mensagem: 'Nenhuma conta conectada ao jogo para buscar o histórico automaticamente.',
    }
  }

  const filtro: Record<string, unknown> = { aba: 'historicoGlobal', pagina: 1 }
  if (alvo.speciesId != null) filtro.speciesId = alvo.speciesId
  if (alvo.nome) filtro.busca = alvo.nome.trim()
  if (alvo.shiny != null) filtro.shiny = !!alvo.shiny

  for (const c of contasOk) {
    const ok = await c.enviarWs({ t: 'market', ...filtro })
    if (ok) {
      ultimasBuscas.set(chave, agora)
      ultimoEnvioGlobal = agora
      return {
        ok: true,
        status: 'enviado',
        conta: c.nome,
        mensagem: `Histórico solicitado via ${c.nome}. Os preços atualizam sozinhos assim que o servidor responder.`,
      }
    }
  }

  return {
    ok: false,
    status: 'sem-ws',
    mensagem: 'Recarregue uma conta do jogo uma vez para ativar a leitura automática do histórico.',
  }
}

// ------------------------------------------------------------------ Calculadora de preços locais

const moedaDe = (m?: string): MoedaMercado => (m === 'orb' ? 'orb' : 'gold')

function quantilPonderado(itens: { v: number; w: number }[], p: number): number | undefined {
  if (!itens.length) return undefined
  const ord = [...itens].sort((a, b) => a.v - b.v)
  const totalW = ord.reduce((s, x) => s + x.w, 0)
  if (totalW <= 0) return Math.round(ord[Math.floor(ord.length / 2)].v)
  let acc = 0
  for (const x of ord) {
    acc += x.w
    if (acc / totalW >= p) return Math.round(x.v)
  }
  return Math.round(ord[ord.length - 1].v)
}

export function especiesObservadas(): EspecieObservada[] {
  const mapa = new Map<string, EspecieObservada>()
  for (const a of observados()) {
    if (a.tipo !== 'pokemon' || !a.nome || a.nome === '?') continue
    const k = normalizar(a.nome)
    const atual = mapa.get(k) ?? { nome: a.nome, speciesId: a.speciesId, vendas: 0, anuncios: 0 }
    if (!atual.speciesId && a.speciesId) atual.speciesId = a.speciesId
    if (a.origem === 'venda') atual.vendas++
    else atual.anuncios++
    mapa.set(k, atual)
  }
  return [...mapa.values()].sort((a, b) => b.vendas - a.vendas || b.anuncios - a.anuncios || a.nome.localeCompare(b.nome))
}

export function avaliarPrecoMercado(alvo: AlvoAvaliacao): AvaliacaoMercado {
  const alvoNome = alvo.nome ? normalizar(alvo.nome) : ''
  const agora = Date.now()
  const limiteAnuncio = agora - 7 * 86_400_000
  const limiteVenda = agora - DIAS * 86_400_000

  const daEspecie = observados().filter((a) => {
    if (a.tipo !== 'pokemon' || a.shiny !== !!alvo.shiny) return false
    const t = a.quando ?? a.vistoEm
    if (a.origem === 'venda' && t < limiteVenda) return false
    if (a.origem === 'anuncio' && a.vistoEm < limiteAnuncio) return false
    if (alvo.speciesId && a.speciesId) return a.speciesId === alvo.speciesId
    return alvoNome ? normalizar(a.nome) === alvoNome : false
  })

  const montar = (moeda: MoedaMercado): ResumoMoeda => {
    const lista = daEspecie.filter((a) => moedaDe(a.moeda) === moeda)
    const vendas = lista.filter((a) => a.origem === 'venda')
    const anunciosLista = lista.filter((a) => a.origem === 'anuncio')

    const pontuar = (a: Anuncio) => {
      let dist = 0
      if (alvo.quality != null && a.quality != null) dist += Math.abs(alvo.quality - a.quality) * 6
      if (alvo.potencia != null && a.potencia != null) dist += Math.abs(alvo.potencia - a.potencia) * 1.3
      if (alvo.nota != null && a.nota != null) dist += Math.abs(alvo.nota - a.nota) * 0.7
      if (alvo.level != null && a.level != null) dist += Math.min(2, Math.abs(alvo.level - a.level) / Math.max(200, alvo.level * 0.5))
      if (alvo.ivTotal != null && a.ivTotal != null) dist += Math.abs(alvo.ivTotal - a.ivTotal) / 45
      if (alvo.refinoTotal != null && a.refinoTotal != null) dist += Math.abs(alvo.refinoTotal - a.refinoTotal) * 0.15
      if (alvo.tmAoe != null && a.tmAoe != null && alvo.tmAoe !== a.tmAoe) dist += 0.4

      const dias = Math.max(0, (agora - (a.quando ?? a.vistoEm)) / 86_400_000)
      const pesoTempo = Math.exp(-dias / 14)
      const pesoOrigem = a.origem === 'venda' ? 2.5 : 0.7
      const similaridade = 1 / (1 + dist)
      return { v: a.preco / Math.max(1, a.qtd), w: similaridade * pesoTempo * pesoOrigem, similaridade, a }
    }

    const baseUsada: ResumoMoeda['baseUsada'] = vendas.length >= 2 ? 'vendas' : lista.length > 0 ? 'misto' : 'nenhuma'
    const baseCalc = baseUsada === 'vendas' ? vendas : lista
    const ponderados = baseCalc.map(pontuar)

    const precosVenda = vendas.map((v) => v.preco / Math.max(1, v.qtd)).sort((a, b) => a - b)
    const precosAnuncio = anunciosLista.map((v) => v.preco / Math.max(1, v.qtd)).sort((a, b) => a - b)

    const sugeridoRapido = quantilPonderado(ponderados, 0.25)
    const sugeridoJusto = quantilPonderado(ponderados, 0.5)
    const sugeridoEsperar = quantilPonderado(ponderados, 0.75)

    const confianca: ResumoMoeda['confianca'] =
      vendas.length >= 6 ? 'alta' : vendas.length >= 2 || lista.length >= 5 ? 'media' : lista.length >= 1 ? 'baixa' : 'sem-dados'

    const comparaveis: ComparavelMercado[] = lista
      .map(pontuar)
      .sort((x, y) => Number(y.a.origem === 'venda') - Number(x.a.origem === 'venda') || y.similaridade - x.similaridade)
      .slice(0, 15)
      .map(({ a, v, similaridade }) => ({
        origem: a.origem,
        preco: Math.round(v),
        moeda,
        nivel: a.level,
        nota: a.nota,
        quality: a.quality,
        potencia: a.potencia,
        ivTotal: a.ivTotal,
        refinoTotal: a.refinoTotal,
        tmElemental: a.tmElemental,
        tmAoe: a.tmAoe,
        quando: a.quando ?? a.vistoEm,
        similaridade: Math.round(similaridade * 100),
      }))

    return {
      moeda,
      vendasN: vendas.length,
      anunciosN: anunciosLista.length,
      mediaVendas: precosVenda.length ? Math.round(precosVenda.reduce((s, x) => s + x, 0) / precosVenda.length) : undefined,
      medianaVendas: precosVenda.length ? Math.round(precosVenda[Math.floor(precosVenda.length / 2)]) : undefined,
      minVenda: precosVenda[0] != null ? Math.round(precosVenda[0]) : undefined,
      maxVenda: precosVenda.length ? Math.round(precosVenda[precosVenda.length - 1]) : undefined,
      mediaAnuncios: precosAnuncio.length ? Math.round(precosAnuncio.reduce((s, x) => s + x, 0) / precosAnuncio.length) : undefined,
      minAnuncio: precosAnuncio[0] != null ? Math.round(precosAnuncio[0]) : undefined,
      sugeridoRapido,
      sugeridoJusto,
      sugeridoEsperar,
      liquidoRapido: sugeridoRapido != null ? liquidoAposTaxa(sugeridoRapido, moeda) : undefined,
      liquidoJusto: sugeridoJusto != null ? liquidoAposTaxa(sugeridoJusto, moeda) : undefined,
      liquidoEsperar: sugeridoEsperar != null ? liquidoAposTaxa(sugeridoEsperar, moeda) : undefined,
      baseUsada,
      confianca,
      comparaveis,
    }
  }

  return {
    orb: montar('orb'),
    gold: montar('gold'),
    totalObservado: observados().filter((a) => a.tipo === 'pokemon').length,
  }
}
