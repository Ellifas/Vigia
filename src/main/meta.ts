import { net } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { MetaDados } from '@shared/types'
import { pastaDados } from './store'

// Dados públicos do meta PvP, gerados pelo projeto comunitário "Pokepocket Ferramentas"
// (https://iampiscis.github.io/pokepocketferramentas/), atualizados 2x por dia a partir das
// partidas ranqueadas Mestre+. Só lemos os JSON públicos; o crédito aparece na tela de PvP.
export const FONTE_META = 'https://iampiscis.github.io/pokepocketferramentas/'
const URL_TIER = FONTE_META + 'tier/tier.json'
const URL_POS = FONTE_META + 'posicionamento/posicionamento.json'
const VALIDADE_MS = 3 * 3_600_000

const arqCache = () => join(pastaDados(), 'meta-cache.json')
let cache: MetaDados | null = null

function lerCache(): MetaDados | null {
  try {
    if (existsSync(arqCache())) return JSON.parse(readFileSync(arqCache(), 'utf8'))
  } catch {
    /* cache corrompido: baixa de novo */
  }
  return null
}

async function baixar<T>(url: string): Promise<T> {
  const r = await net.fetch(url, { cache: 'no-cache' })
  if (!r.ok) throw new Error(`HTTP ${r.status} em ${url}`)
  return (await r.json()) as T
}

export async function obterMeta(forcar = false): Promise<MetaDados> {
  cache ??= lerCache()
  if (!forcar && cache && Date.now() - cache.carregadoEm < VALIDADE_MS && !cache.erro) return cache
  try {
    const [tier, pos] = await Promise.all([baixar<any>(URL_TIER), baixar<any>(URL_POS)])
    cache = {
      carregadoEm: Date.now(),
      tier: { geradoEm: tier.geradoEm, versaoJogo: tier.versaoJogo, janelas: tier.janelas },
      posicionamento: { geradoEm: pos.geradoEm, jogadores: pos.jogadores ?? [], outros: pos.outros ?? [] },
    }
    writeFileSync(arqCache(), JSON.stringify(cache))
    return cache
  } catch (e) {
    const msg = (e as Error).message
    if (cache) return { ...cache, erro: `Não atualizou (${msg}); mostrando dados de ${new Date(cache.carregadoEm).toLocaleString('pt-BR')}` }
    return { carregadoEm: 0, erro: msg }
  }
}
