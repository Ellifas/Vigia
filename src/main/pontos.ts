import { BrowserWindow } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Live, StatusLive } from '@shared/types'
import { paginaDoCanal, particaoDaLive } from '@shared/lives'
import { gravarJson, pastaDados } from './store'

// Auditor de pontos: o player leve não mostra o saldo. De tempos em tempos (uma live por vez) ele abre a página
// completa do canal ESCONDIDA, na sua sessão logada, e lê o saldo na resposta que a própria página recebe
// (Twitch: ChannelPointsContext → communityPoints.balance). Só observa: não clica, não resgata, não envia nada.
// Kick: a página busca GET /api/v2/channels/<canal>/points (o mesmo número do chat, mas exato).

interface Leitura {
  em: number
  saldo: number
}
interface Pista {
  em: number
  canal: string
  url: string
  caminho: string
  valor: number
}

const arq = () => join(pastaDados(), 'lives-pontos.json')
const arqPistas = () => join(pastaDados(), 'lives-pontos-pistas.json')
const chave = (l: Pick<Live, 'plataforma' | 'canal'>) => `${l.plataforma}:${l.canal}`
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms))

function lerJson<T>(a: string, padrao: T): T {
  try {
    return existsSync(a) ? JSON.parse(readFileSync(a, 'utf8')) : padrao
  } catch {
    return padrao
  }
}

/** "980" → 980; "1.2K" / "1,2 mil" → 1200; "3.4M" / "3,4 mi" → 3400000; "12.345" → 12345. */
export function numeroAbreviado(t: string): number | undefined {
  const m = /([\d.,]+)\s*(k|mil|m|mi|mi\.)?\b/i.exec(t.replace(/ /g, ' ').trim())
  if (!m) return undefined
  const suf = (m[2] ?? '').toLowerCase()
  const mult = suf === 'k' || suf === 'mil' ? 1e3 : suf.startsWith('m') ? 1e6 : 1
  const n = mult === 1 ? Number(m[1].replace(/[.,]/g, '')) : Number(m[1].replace(',', '.'))
  return Number.isFinite(n) ? Math.round(n * mult) : undefined
}

/** Procura, num JSON qualquer, números cujo caminho fala de pontos. */
function camposDePontos(o: unknown, caminho = '', saida: { caminho: string; valor: number }[] = [], prof = 0) {
  if (!o || typeof o !== 'object' || prof > 8 || saida.length > 40) return saida
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
    const c = caminho ? `${caminho}.${k}` : k
    if (typeof v === 'number' && /point|balance/i.test(c)) saida.push({ caminho: c, valor: v })
    else if (v && typeof v === 'object') camposDePontos(v, c, saida, prof + 1)
  }
  return saida
}

export class AuditorPontos {
  private hist: Record<string, Leitura[]> = lerJson(arq(), {})
  private pistas: Pista[] = lerJson(arqPistas(), [])
  private ultima = new Map<string, number>()
  private rodando = false

  /** A cada 5 s: se for a hora, lê o saldo de UMA live no ar (a que está há mais tempo sem leitura). */
  tique(lives: Live[], noAr: (id: string) => boolean, minutos = 20) {
    if (this.rodando) return
    const agora = Date.now()
    const alvo = lives
      .filter((l) => l.ativa && noAr(l.id))
      .map((l) => ({ l, ult: this.ultima.get(chave(l)) ?? 0 }))
      .filter((x) => agora - x.ult > minutos * 60_000)
      .sort((a, b) => a.ult - b.ult)[0]?.l
    if (alvo) void this.ler(alvo)
  }

  private async ler(l: Live) {
    this.rodando = true
    this.ultima.set(chave(l), Date.now())
    const w = new BrowserWindow({
      show: false,
      width: 1280,
      height: 800,
      webPreferences: { partition: particaoDaLive(l), autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false },
    })
    let saldo: number | undefined
    try {
      w.webContents.setAudioMuted(true)
      w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      const dbg = w.webContents.debugger
      dbg.attach('1.3')
      const interessa = new Map<string, string>() // requestId -> url
      dbg.on('message', (_e, metodo, p: any) => {
        if (metodo === 'Network.responseReceived') {
          const u: string = p.response?.url ?? ''
          const ok = l.plataforma === 'twitch' ? /^https:\/\/gql\.twitch\.tv\//.test(u) : /^https:\/\/(web\.)?kick\.com\/api\//.test(u) && /json/i.test(p.response?.mimeType ?? '')
          if (ok) interessa.set(p.requestId, u)
        } else if (metodo === 'Network.loadingFinished' && interessa.has(p.requestId)) {
          const url = interessa.get(p.requestId)!
          interessa.delete(p.requestId)
          dbg
            .sendCommand('Network.getResponseBody', { requestId: p.requestId })
            .then((r: any) => {
              const corpo = r.base64Encoded ? Buffer.from(r.body, 'base64').toString('utf8') : r.body
              if (!/point|balance/i.test(corpo)) return
              const json = JSON.parse(corpo)
              // Kick: o saldo do chat vem de GET /api/v2/channels/<canal>/points (campo points; no chat aparece abreviado).
              if (l.plataforma === 'kick' && /\/api\/v2\/channels\/[^/]+\/points$/.test(url.replace(/\?.*/, ''))) {
                const v = Number(json?.data?.points ?? json?.points)
                if (Number.isFinite(v)) saldo = v
                return
              }
              const campos = camposDePontos(json)
              if (l.plataforma === 'twitch') {
                const c = campos.find((x) => /communityPoints\.balance$/.test(x.caminho))
                if (c) saldo = c.valor
              } else {
                // Outras respostas da Kick com campos de pontos: só para diagnóstico.
                for (const c of campos) this.pistas.push({ em: Date.now(), canal: l.canal, url: url.replace(/\?.*/, ''), caminho: c.caminho, valor: c.valor })
              }
            })
            .catch(() => {})
        }
      })
      void dbg.sendCommand('Network.enable').catch(() => {})
      void w.loadURL(paginaDoCanal(l)).catch(() => {})
      for (let i = 0; i < 25 && saldo === undefined; i++) {
        await espera(1000)
        // Kick: o número ao lado do chat (abreviado, ex. "1.2K" / "1,2 mil") — reserva se a resposta não vier.
        if (l.plataforma === 'kick' && i >= 8 && saldo === undefined) {
          const t: string | null = await w.webContents
            .executeJavaScript(`(document.querySelector('[data-testid="channel-points-value"]') || {}).textContent || null`, true)
            .catch(() => null)
          const v = t ? numeroAbreviado(t) : undefined
          if (v !== undefined && i >= 15) saldo = v // dá um tempo para a resposta exata chegar antes
        }
      }
      if (saldo === undefined) await espera(3000) // respostas que ainda estavam chegando
    } catch {
      /* página não abriu: tenta na próxima rodada */
    } finally {
      if (!w.isDestroyed()) w.destroy()
      this.rodando = false
    }
    if (saldo !== undefined) {
      const lista = (this.hist[chave(l)] ??= [])
      lista.push({ em: Date.now(), saldo })
      if (lista.length > 300) lista.splice(0, lista.length - 300)
      gravarJson(arq(), this.hist)
    }
    if (this.pistas.length) {
      if (this.pistas.length > 200) this.pistas.splice(0, this.pistas.length - 200)
      gravarJson(arqPistas(), this.pistas)
    }
  }

  /** Pontos ganhos desde t (só subidas; trocas não contam). undefined se ainda não há 2 leituras com 30+ min entre elas. */
  ganhoDesde(l: Live, t: number): number | undefined {
    const r = (this.hist[chave(l)] ?? []).filter((x) => x.em >= t)
    if (r.length < 2 || r[r.length - 1].em - r[0].em < 30 * 60_000) return undefined
    let g = 0
    for (let i = 1; i < r.length; i++) g += Math.max(0, r[i].saldo - r[i - 1].saldo)
    return g
  }

  /** Saldo mais recente e quanto subiu por hora nas últimas ~3 h (sem contar trocas, que fazem o saldo cair). */
  status(l: Live): Pick<StatusLive, 'saldoPontos' | 'saldoEm' | 'ganhoPorHora'> {
    const lista = this.hist[chave(l)] ?? []
    const ult = lista[lista.length - 1]
    if (!ult) return {}
    const janela = lista.filter((x) => ult.em - x.em <= 3 * 3_600_000)
    let ganho = 0
    for (let i = 1; i < janela.length; i++) ganho += Math.max(0, janela[i].saldo - janela[i - 1].saldo)
    const horas = (ult.em - janela[0].em) / 3_600_000
    return { saldoPontos: ult.saldo, saldoEm: ult.em, ganhoPorHora: horas >= 0.25 ? Math.round(ganho / horas) : undefined }
  }
}
