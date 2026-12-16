import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CONFIG_PADRAO, type Config, type EstatisticaDia } from '@shared/types'

export const pastaDados = () => {
  const p = app.getPath('userData')
  mkdirSync(p, { recursive: true })
  return p
}

function lerJson<T>(arquivo: string, padrao: T): T {
  try {
    if (!existsSync(arquivo)) return padrao
    return JSON.parse(readFileSync(arquivo, 'utf8')) as T
  } catch {
    return padrao
  }
}

// Escrita atômica: grava num .tmp e renomeia, para não corromper se o app fechar no meio.
export function gravarJson(arquivo: string, dados: unknown) {
  const tmp = arquivo + '.tmp'
  writeFileSync(tmp, JSON.stringify(dados, null, 2))
  renameSync(tmp, arquivo)
}

const arqConfig = () => join(pastaDados(), 'config.json')
const arqStats = () => join(pastaDados(), 'estatisticas.json')

export function lerConfig(): Config {
  const c = lerJson<Partial<Config> & { livesRecarregarHoras?: number }>(arqConfig(), {})
  // Migração da 0.1: "gravar" (conta) e "sessao" (live) saíram; livesRecarregarHoras foi para livesOpcoes.
  const contas = (c.contas ?? []).map(({ id, nome, url, ativa }) => ({ id, nome, url, ativa }))
  const lives = (c.lives ?? []).map(({ id, plataforma, canal, ativa }) => ({ id, plataforma, canal, ativa }))
  const livesOpcoes = { ...CONFIG_PADRAO.livesOpcoes, ...c.livesOpcoes }
  if (c.livesRecarregarHoras != null && !c.livesOpcoes) livesOpcoes.recarregarHoras = c.livesRecarregarHoras
  return {
    contas,
    lives,
    alertas: { ...CONFIG_PADRAO.alertas, ...c.alertas },
    monitor: { ...CONFIG_PADRAO.monitor, ...c.monitor },
    mercado: { ...CONFIG_PADRAO.mercado, ...c.mercado },
    desempenho: { ...CONFIG_PADRAO.desempenho, ...c.desempenho },
    livesOpcoes,
    modoJogo: { ...CONFIG_PADRAO.modoJogo, ...c.modoJogo },
    reset: { ...CONFIG_PADRAO.reset, ...c.reset },
  }
}

export function salvarConfig(c: Config) {
  gravarJson(arqConfig(), c)
}

let stats: Record<string, EstatisticaDia[]> | null = null
let statsSujo = false

export function estatisticas(): Record<string, EstatisticaDia[]> {
  if (!stats) stats = lerJson(arqStats(), {})
  return stats
}

export const hoje = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function statDoDia(contaId: string): EstatisticaDia {
  const s = estatisticas()
  const lista = (s[contaId] ??= [])
  const d = hoje()
  let e = lista.find((x) => x.data === d)
  if (!e) {
    e = { data: d, segundosOnline: 0, quedas: 0, recuperadasSozinho: 0 }
    lista.push(e)
    if (lista.length > 90) lista.splice(0, lista.length - 90)
  }
  statsSujo = true
  return e
}

export function persistirEstatisticas() {
  if (stats && statsSujo) {
    gravarJson(arqStats(), stats)
    statsSujo = false
  }
}
