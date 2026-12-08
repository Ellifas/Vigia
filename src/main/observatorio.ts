import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { MeuPokemon } from '@shared/types'
import { gravarJson, pastaDados } from './store'

export type { MeuPokemon }

// Observatório do mercado: guarda, passivamente, tudo o que as suas contas VEEM no mercado do jogo (vitrine, espécies,
// favoritos, leilão, histórico de vendas) e os seus próprios pokémons (do "welcome"). Nada é pedido ao servidor:
// só cresce quando você (ou a conta) abre essas telas. É a base de dados do Agente de compras e da Calculadora.

export interface Anuncio {
  chave: string // origem:id
  origem: 'anuncio' | 'venda' // anúncio visto à venda / venda concluída (histórico)
  aba: string
  id: number
  vistoEm: number
  quando?: number // criado (anúncio) ou vendido (venda)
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

let anuncios: Record<string, Anuncio> | null = null
let meus: Record<string, MeuPokemon[]> | null = null
let medias: { em: number; dias: number; itens: unknown } | null = null
let exemplos: Record<string, unknown> | null = null
let sujo = false

const todos = () => (anuncios ??= ler<Record<string, Anuncio>>(arq(), {}))
const meusPorConta = () => (meus ??= ler<Record<string, MeuPokemon[]>>(arqMeus(), {}))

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

/** Mensagem "market" (qualquer aba com linhas). */
function lerMarket(msg: any) {
  const aba = String(msg.aba ?? '?')
  const linhas: any[] = Array.isArray(msg.linhas) ? msg.linhas : Array.isArray(msg.vendas) ? msg.vendas : Array.isArray(msg.itens) ? msg.itens : []
  if (aba === 'medias') {
    medias = { em: Date.now(), dias: Number(msg.dias) || 7, itens: msg.medias ?? {} }
    sujo = true
    return
  }
  if (!linhas.length) return
  // Guarda 1 exemplo cru por aba (para conferir o formato de abas novas, como o histórico de vendas).
  exemplos ??= ler<Record<string, unknown>>(arqExemplo(), {})
  if (!exemplos[aba]) {
    exemplos[aba] = linhas[0]
    gravarJson(arqExemplo(), exemplos)
  }
  const venda = aba.startsWith('historico')
  const agora = Date.now()
  for (const r of linhas) {
    if (!r || typeof r !== 'object') continue
    const preco = num(r.preco) ?? num(r.valor) ?? num(r.precoUnit)
    const id = num(r.id) ?? num(r.anuncioId)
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
      speciesId: f.speciesId,
      shiny: f.shiny ?? false,
      preco,
      moeda: String(r.moeda ?? 'orb'),
      qtd: num(r.qtd) ?? 1,
      tipo: String(r.tipo ?? (r.ficha ? 'pokemon' : 'item')),
      estado: r.estado,
      vendedor: r.vendedor,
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
      favoritos: num(r.favoritos),
    }
    sujo = true
  }
}

/** "welcome": a lista completa dos pokémons da conta. */
function lerWelcome(conta: string, msg: any) {
  const eu = msg?.estado?.eu ?? msg?.eu ?? msg?.estado
  const pks: any[] = Array.isArray(eu?.pokemons) ? eu.pokemons : []
  if (!pks.length) return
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

export const TIPOS_DO_OBSERVATORIO = new Set(['market', 'welcome'])

export function observar(conta: string, msg: any) {
  if (msg?.t === 'market') lerMarket(msg)
  else if (msg?.t === 'welcome') lerWelcome(conta, msg)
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
export const mediasDeItens = () => medias
