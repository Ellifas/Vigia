import { randomUUID } from 'node:crypto'
import type { Config, EstadoLive, Live, Oficiais, Oficial, Plataforma } from '@shared/types'

// Streamers oficiais do jogo (os canais cujos pontos viram bônus no pokeidle) e o modo "seguir oficiais":
// o Vigia mantém abertas, sozinho, as lives oficiais que estão no ar, até o limite por plataforma.
// Só mexe nas lives do próprio Vigia; nada é enviado ao jogo.

export const oficiais: Oficiais = { twitch: [], kick: [], em: 0 }

const PLATAFORMAS: Plataforma[] = ['twitch', 'kick']
const novoId = () => randomUUID().slice(0, 8)
const chave = (p: Plataforma, canal: string) => `${p}:${canal}`

/** Guarda a lista nova vinda do servidor. Devolve true se mudou algo. */
export function atualizarOficiais(novo: Partial<Record<Plataforma, Oficial[]>>): boolean {
  let mudou = false
  for (const p of PLATAFORMAS) {
    const l = novo[p]
    if (!l) continue
    if (JSON.stringify(l) !== JSON.stringify(oficiais[p])) mudou = true
    oficiais[p] = l
  }
  oficiais.em = Date.now()
  return mudou
}

/** Clicou num canal dentro do jogo: garante que a live está na lista e ligada. */
export function comLiveAberta(cfg: Config, p: Plataforma, canal: string): { lives: Live[]; id: string; nova: boolean } {
  const existente = cfg.lives.find((l) => l.plataforma === p && l.canal === canal)
  if (existente) {
    // Escolhida por você: deixa de ser "automática" (não sai sozinha).
    const lives = cfg.lives.map((l) => (l.id === existente.id ? { ...l, ativa: true, auto: false } : l))
    return { lives, id: existente.id, nova: false }
  }
  const id = novoId()
  return { lives: [...cfg.lives, { id, plataforma: p, canal, ativa: true }], id, nova: true }
}

const adicionadaEm = new Map<string, number>() // id da live -> quando o modo automático abriu
const offlineDesde = new Map<string, number>() // id da live -> desde quando a página diz "offline"
const descartadas = new Map<string, number>() // plataforma:canal -> não reabrir antes de
const MIN = 60_000

/** Você removeu uma live automática: não reabre esse canal por 6 h. */
export function registrarRemovidas(antes: Live[], depois: Live[]) {
  for (const l of antes) if (l.auto && !depois.some((d) => d.id === l.id)) descartadas.set(chave(l.plataforma, l.canal), Date.now() + 6 * 60 * MIN)
}

/**
 * Calcula a lista de lives do modo "seguir oficiais". Devolve a lista nova, ou null se nada muda.
 * Sai: live automática cujo canal o servidor diz que acabou, ou que a página mostra offline há 3+ min.
 * Entra: oficiais ao vivo (mais espectadores primeiro) até completar o limite por plataforma, contando as suas.
 */
export function ajustarAutomaticas(cfg: Config, estadoDe: (id: string) => EstadoLive | undefined, agora = Date.now()): Live[] | null {
  const op = cfg.livesOpcoes
  let lista = [...cfg.lives]
  let mudou = false

  if (!op.seguirOficiais) {
    // Desligou o modo: as que ele abriu continuam, mas passam a ser suas.
    if (!lista.some((l) => l.auto)) return null
    return lista.map((l) => (l.auto ? { ...l, auto: false } : l))
  }
  if (!oficiais.em) return null

  for (const p of PLATAFORMAS) {
    const ofs = oficiais[p]
    for (const l of lista.filter((x) => x.auto && x.plataforma === p)) {
      if (!adicionadaEm.has(l.id)) adicionadaEm.set(l.id, 0) // veio de antes de reiniciar o Vigia
      if (estadoDe(l.id) === 'offline') {
        if (!offlineDesde.has(l.id)) offlineDesde.set(l.id, agora)
      } else offlineDesde.delete(l.id)
      const o = ofs.find((x) => x.canal === l.canal)
      const servidorDizQueAcabou = !!o && !o.aoVivo && oficiais.em > (adicionadaEm.get(l.id) ?? 0)
      const paginaOffline = (offlineDesde.get(l.id) ?? Infinity) < agora - 3 * MIN
      if (servidorDizQueAcabou || paginaOffline) {
        lista = lista.filter((x) => x.id !== l.id)
        descartadas.set(chave(p, l.canal), agora + 20 * MIN)
        adicionadaEm.delete(l.id)
        offlineDesde.delete(l.id)
        mudou = true
      }
    }

    // Limite diminuiu: fecha as automáticas com menos espectadores primeiro.
    const espect = (c: string) => ofs.find((x) => x.canal === c)?.espectadores ?? 0
    let ativas = lista.filter((l) => l.plataforma === p && l.ativa)
    const excesso = ativas.length - op.maxPorPlataforma
    if (excesso > 0) {
      const fora = ativas
        .filter((l) => l.auto)
        .sort((a, b) => espect(a.canal) - espect(b.canal))
        .slice(0, excesso)
      if (fora.length) {
        lista = lista.filter((l) => !fora.includes(l))
        mudou = true
      }
      ativas = lista.filter((l) => l.plataforma === p && l.ativa)
    }

    const vagas = op.maxPorPlataforma - ativas.length
    if (vagas <= 0) continue
    const novos = ofs
      .filter((o) => o.aoVivo && !lista.some((l) => l.plataforma === p && l.canal === o.canal) && (descartadas.get(chave(p, o.canal)) ?? 0) < agora)
      .sort((a, b) => b.espectadores - a.espectadores)
      .slice(0, vagas)
    for (const o of novos) {
      const id = novoId()
      adicionadaEm.set(id, agora)
      lista.push({ id, plataforma: p, canal: o.canal, ativa: true, auto: true })
      mudou = true
    }
  }
  return mudou ? lista : null
}
