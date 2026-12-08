import { BrowserWindow, net } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EstadoLive, FaseLive, Live, StatusLive } from '@shared/types'
import { gravarJson, hoje, pastaDados } from './store'

// Verificador das lives: canal FORA DO AR não tem página aberta (custo zero). De tempos em tempos uma checagem leve
// descobre se ele entrou no ar; só aí a interface monta o player. Quando o player mostra offline por 2 min, fecha.
//  - Twitch: baixa a página pública do canal (a mesma que o navegador abre) e lê o JSON-LD "isLiveBroadcast".
//  - Kick: abre o player público escondido por poucos segundos ("Offline" aparece em ~2 s; ao vivo, o vídeo anda em ~5 s).

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36'
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms))

interface Checagem {
  aoVivo: boolean
  titulo?: string
  aoVivoDesde?: number
  espectadores?: string
  avatar?: string
}

const desfazerHtml = (s: string) =>
  s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')

async function checarTwitch(canal: string): Promise<Checagem> {
  const r = await net.fetch(`https://www.twitch.tv/${encodeURIComponent(canal)}`, { headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR' } })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  const html = await r.text()
  const aoVivo = /"isLiveBroadcast":true/.test(html)
  const inicio = /"startDate":"([^"]+)","isLiveBroadcast":true/.exec(html)?.[1]
  const avatar = /"image":"(https:\/\/static-cdn\.jtvnw\.net\/jtv_user_pictures\/[^"]+)"/.exec(html)?.[1]
  const desc = /<meta property="og:description" content="([^"]*)"/.exec(html)?.[1]
  return {
    aoVivo,
    titulo: aoVivo && desc ? desfazerHtml(desc) : undefined,
    aoVivoDesde: inicio ? Date.parse(inicio) || undefined : undefined,
    avatar,
  }
}

const LER_KICK = `(() => {
  const v = document.querySelector('video')
  const txt = (document.body && document.body.innerText || '').slice(0, 400)
  return { t: v ? v.currentTime : -1, offline: /\\boffline\\b/i.test(txt), txt }
})()`

async function checarKick(slug: string): Promise<Checagem> {
  const w = new BrowserWindow({
    show: false,
    width: 320,
    height: 180,
    webPreferences: { partition: 'persist:verificador-kick', backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required', sandbox: true },
  })
  try {
    w.webContents.setAudioMuted(true)
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    void w.loadURL(`https://player.kick.com/${encodeURIComponent(slug)}`).catch(() => {})
    for (let i = 0; i < 16; i++) {
      await espera(1500)
      const r: any = await w.webContents.executeJavaScript(LER_KICK, true).catch(() => null)
      if (!r) continue
      if (r.t > 0.5) {
        // Ex.: "...\n4.5K\n04:48:00" (espectadores e tempo no ar)
        const m = /([\d.,]+\s?[KkMm]?)\s*\n\s*(\d{1,3}):(\d{2}):(\d{2})/.exec(r.txt)
        const desde = m ? Date.now() - ((+m[2] * 60 + +m[3]) * 60 + +m[4]) * 1000 : undefined
        return { aoVivo: true, espectadores: m?.[1].trim(), aoVivoDesde: desde }
      }
      if (r.offline) return { aoVivo: false }
    }
    throw new Error('o player não respondeu')
  } finally {
    w.destroy()
  }
}

interface Info {
  fase: FaseLive
  checando: boolean
  checadaEm?: number
  proximaEm: number
  falhas: number
  offlineNaPaginaDesde?: number
  dados: Partial<Checagem>
}

interface Memoria {
  vistoAoVivoEm: Record<string, number> // plataforma:canal -> quando
  assistido: Record<string, Record<string, number>> // plataforma:canal -> dia -> segundos
}

const arq = () => join(pastaDados(), 'lives-estat.json')
const chave = (l: Pick<Live, 'plataforma' | 'canal'>) => `${l.plataforma}:${l.canal}`

export class Verificador {
  private info = new Map<string, Info>()
  private kickRodando = 0
  private kickEsperando: (() => void)[] = []
  private mem: Memoria
  private sujo = false

  constructor(
    private aoEntrar: (l: Live, c: Checagem) => void,
    private aoSair: (l: Live) => void,
  ) {
    try {
      this.mem = existsSync(arq()) ? JSON.parse(readFileSync(arq(), 'utf8')) : { vistoAoVivoEm: {}, assistido: {} }
    } catch {
      this.mem = { vistoAoVivoEm: {}, assistido: {} }
    }
  }

  private de(l: Live, i: number): Info {
    let x = this.info.get(l.id)
    if (!x) {
      // Primeira checagem na hora (a Kick limita a 3 players de checagem ao mesmo tempo, ver kick()).
      x = { fase: 'verificando', checando: false, proximaEm: Date.now() + i * 200, falhas: 0, dados: {} }
      this.info.set(l.id, x)
    }
    return x
  }

  /** A cada 5 s. */
  tique(lives: Live[], estadoPagina: (id: string) => EstadoLive | undefined, minutos: number) {
    const agora = Date.now()
    for (const id of [...this.info.keys()]) if (!lives.some((l) => l.id === id && l.ativa)) this.info.delete(id)
    lives
      .filter((l) => l.ativa)
      .forEach((l, i) => {
        const x = this.de(l, i)
        const est = estadoPagina(l.id)
        // No ar mas sem player (esperando na fila do rodízio): continua checando se segue no ar.
        if (x.fase === 'no-ar' && est === undefined) {
          x.offlineNaPaginaDesde = undefined
          if (!x.checando && agora >= x.proximaEm) void this.checar(l, x, minutos)
          return
        }
        if (x.fase === 'no-ar') {
          if (est === 'tocando') {
            this.mem.vistoAoVivoEm[chave(l)] = agora
            const dia = (this.mem.assistido[chave(l)] ??= {})
            dia[hoje()] = (dia[hoje()] ?? 0) + 5
            this.sujo = true
          }
          // O player diz offline há 45 s: fecha a página (a vaga vai para a próxima da fila) e volta a só checar.
          if (est === 'offline') x.offlineNaPaginaDesde ??= agora
          else x.offlineNaPaginaDesde = undefined
          if (x.offlineNaPaginaDesde && agora - x.offlineNaPaginaDesde > 45_000) {
            x.fase = 'fora-do-ar'
            x.offlineNaPaginaDesde = undefined
            x.dados = { avatar: x.dados.avatar }
            x.proximaEm = agora + minutos * 60_000
            this.aoSair(l)
          }
          return
        }
        if (!x.checando && agora >= x.proximaEm) void this.checar(l, x, minutos)
      })
  }

  private async checar(l: Live, x: Info, minutos: number) {
    x.checando = true
    try {
      const c =
        l.plataforma === 'twitch'
          ? await checarTwitch(l.canal)
          : await this.kick(() => checarKick(l.canal))
      x.falhas = 0
      x.checadaEm = Date.now()
      x.dados = { ...x.dados, ...c, avatar: c.avatar ?? x.dados.avatar }
      if (c.aoVivo) {
        const antes = x.fase
        x.fase = 'no-ar'
        x.proximaEm = Date.now() + minutos * 60_000 + Math.random() * 20_000 // se ficar na fila, rechecado nesse ritmo
        this.mem.vistoAoVivoEm[chave(l)] = Date.now()
        this.sujo = true
        if (antes === 'fora-do-ar') this.aoEntrar(l, c)
      } else {
        x.fase = 'fora-do-ar'
        // Próxima checagem em N min, com até 20 s de folga aleatória para não checar todos juntos.
        x.proximaEm = Date.now() + minutos * 60_000 + Math.random() * 20_000
      }
    } catch {
      x.falhas++
      x.checadaEm = Date.now()
      if (x.fase === 'verificando') x.fase = 'fora-do-ar'
      // Na fila e a checagem falhou 3x seguidas: considera fora do ar (sem página não dá para confirmar de outro jeito).
      if (x.fase === 'no-ar' && x.falhas >= 3) x.fase = 'fora-do-ar'
      x.proximaEm = Date.now() + Math.min(5 * 60_000, 30_000 * 2 ** (x.falhas - 1)) // 30 s, 1, 2, 4, 5 min
    } finally {
      x.checando = false
    }
  }

  // Até 3 checagens da Kick ao mesmo tempo (cada uma abre um player escondido por ~3–5 s).
  private async kick<T>(f: () => Promise<T>): Promise<T> {
    if (this.kickRodando >= 3) await new Promise<void>((r) => this.kickEsperando.push(r))
    this.kickRodando++
    try {
      return await f()
    } finally {
      this.kickRodando--
      this.kickEsperando.shift()?.()
    }
  }

  /** Botão "Verificar agora", ou o jogo avisou que um oficial entrou no ar. */
  checarAgora(id: string) {
    const x = this.info.get(id)
    if (x && x.fase !== 'no-ar') x.proximaEm = 0
  }

  status(l: Live): Partial<StatusLive> {
    const x = this.info.get(l.id)
    const assistidoHojeS = this.mem.assistido[chave(l)]?.[hoje()] ?? 0
    const vistoAoVivoEm = this.mem.vistoAoVivoEm[chave(l)]
    if (!x) return { assistidoHojeS, vistoAoVivoEm }
    return {
      fase: x.fase,
      checando: x.checando,
      checadaEm: x.checadaEm,
      proximaChecagemEm: x.fase === 'fora-do-ar' ? x.proximaEm : undefined,
      titulo: x.dados.titulo,
      aoVivoDesde: x.dados.aoVivoDesde,
      espectadores: x.dados.espectadores,
      avatar: x.dados.avatar,
      vistoAoVivoEm,
      assistidoHojeS,
    }
  }

  salvar() {
    if (!this.sujo) return
    this.sujo = false
    // Guarda 30 dias de tempo assistido.
    const limite = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10)
    for (const dias of Object.values(this.mem.assistido)) for (const d of Object.keys(dias)) if (d < limite) delete dias[d]
    gravarJson(arq(), this.mem)
  }
}
