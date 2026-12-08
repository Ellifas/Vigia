import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AvisoMercado, Oficial, Plataforma } from '@shared/types'
import { pastaDados } from './store'

// Lê mensagens do jogo (já recebidas pela aba da conta) e transforma em informação útil.
// Nada aqui envia mensagem ao jogo.

export const TIPOS_LIDOS = new Set(['mercado.favPreco'])

const arq = () => join(pastaDados(), 'mercado-avisos.json')
let avisos: AvisoMercado[] | null = null

export function avisosMercado(): AvisoMercado[] {
  if (!avisos) {
    try {
      avisos = existsSync(arq()) ? JSON.parse(readFileSync(arq(), 'utf8')) : []
    } catch {
      avisos = []
    }
  }
  return avisos!
}

const nomeMoeda = (m?: string) => (m === 'orb' ? 'gemas' : 'ouro')
export const formatarPreco = (v: number, moeda?: string) => `${Math.round(v).toLocaleString('pt-BR')} ${nomeMoeda(moeda)}`

export interface SaidaLeitor {
  avisos: AvisoMercado[]
}

export function lerMensagem(contaId: string, msg: any): SaidaLeitor | null {
  if (msg?.t === 'mercado.favPreco') {
    const novos: AvisoMercado[] = []
    for (const a of Array.isArray(msg.avisos) ? msg.avisos : []) {
      const an = a?.anuncio
      const de = a?.de
      const preco = Number(an?.preco)
      const antes = Number(de?.preco)
      if (!an?.ficha || !Number.isFinite(preco) || !Number.isFinite(antes)) continue
      const mesmaMoeda = de.moeda === an.moeda
      const f = an.ficha
      novos.push({
        em: Date.now(),
        contaId,
        nome: String(f.apelido ? `${f.nome} "${f.apelido}"` : (f.nome ?? `#${f.speciesId ?? '?'}`)),
        speciesId: Number(f.speciesId) || undefined,
        looktype: Number(f.looktype) || undefined,
        shiny: !!f.shiny,
        nivel: Number(f.level) || undefined,
        preco,
        moeda: an.moeda,
        precoAntes: antes,
        moedaAntes: de.moeda,
        direcao: !mesmaMoeda ? 'mudou' : preco < antes ? 'caiu' : 'subiu',
        pct: mesmaMoeda && antes > 0 ? Math.round(((preco - antes) / antes) * 100) : undefined,
        enquantoFora: msg.fora === true,
      })
    }
    if (!novos.length) return null
    const l = avisosMercado()
    l.push(...novos)
    if (l.length > 500) l.splice(0, l.length - 500)
    writeFileSync(arq(), JSON.stringify(l))
    return { avisos: novos }
  }
  return null
}

// Lista de streamers oficiais (estado.twitch.oficiais / estado.kick.oficiais). Vem no "welcome" e em deltas do
// "estado" quando muda. Só entram os canais "ativo" (os que dão pontos trocáveis no jogo).
export function lerOficiais(msg: any): Partial<Record<Plataforma, Oficial[]>> | null {
  const achados: Partial<Record<Plataforma, Oficial[]>> = {}
  const visitar = (o: any, prof: number) => {
    if (!o || typeof o !== 'object' || prof > 4) return
    for (const p of ['twitch', 'kick'] as const) {
      const lista = o[p]?.oficiais
      if (Array.isArray(lista))
        achados[p] = lista
          .filter((x: any) => x && x.ativo !== false && (x.login || x.slug))
          .map((x: any) => ({
            canal: String(x.login ?? x.slug).toLowerCase(),
            nome: String(x.nome || x.login || x.slug),
            aoVivo: !!x.aoVivo,
            espectadores: Number(x.espectadores) || 0,
          }))
    }
    for (const k of ['estado', 'eu', 'd', 'dados']) visitar(o[k], prof + 1)
  }
  visitar(msg, 0)
  return Object.keys(achados).length ? achados : null
}
