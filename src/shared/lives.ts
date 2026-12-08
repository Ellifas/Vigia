import type { Live, Plataforma } from './types'

// Twitch: sempre a página completa. Medido em 2026-12-05 com o auditor: o player embutido (player.twitch.tv) rendeu
// 20–50 pontos em 40 min, quando o normal é ~80 (10 a cada 5 min), e sem o baú. Kick: o player leve abre a mesma
// conexão de espectador da página completa.
export const urlDaLive = (l: Pick<Live, 'plataforma' | 'canal'>, leve: boolean) =>
  l.plataforma === 'twitch'
    ? `https://www.twitch.tv/${l.canal}`
    : leve
      ? `https://player.kick.com/${l.canal}`
      : `https://kick.com/${l.canal}`

// Página completa do canal (chat, pontos, baú): aberta só quando você pede, para fazer a troca de pontos.
export const paginaDoCanal = (l: Pick<Live, 'plataforma' | 'canal'>) =>
  l.plataforma === 'twitch' ? `https://www.twitch.tv/${l.canal}` : `https://kick.com/${l.canal}`

export const particaoDaLive = (l: Pick<Live, 'plataforma'>) => `persist:live-${l.plataforma}`

// Link de canal vindo do jogo (a lista "Twitch/Kick ao vivo" usa <a href="https://www.twitch.tv/<login>" target=_blank>
// e "https://kick.com/<slug>"). Logins/OAuth e outras páginas não são canal e seguem o caminho normal.
const RESERVADAS_TWITCH = new Set(
  'login signup logout oauth2 directory settings subscriptions inventory wallet drops search downloads jobs turbo prime videos popout embed passport-callback user p friends messages payments moderator broadcast'.split(' '),
)
const RESERVADAS_KICK = new Set(
  'login signup logout oauth categories browse following search dashboard settings terms privacy dmca faq careers contact about community-guidelines transparency legal video clips social'.split(' '),
)

export function canalDoLink(url: string): { plataforma: Plataforma; canal: string } | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (u.protocol !== 'https:') return null
  const host = u.hostname.toLowerCase()
  const partes = u.pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p).toLowerCase())
  if (partes.length !== 1) return null
  const [canal] = partes
  if (['twitch.tv', 'www.twitch.tv', 'm.twitch.tv'].includes(host) && /^[a-z0-9_]{2,25}$/.test(canal) && !RESERVADAS_TWITCH.has(canal))
    return { plataforma: 'twitch', canal }
  if (['kick.com', 'www.kick.com'].includes(host) && /^[a-z0-9_-]{2,40}$/.test(canal) && !RESERVADAS_KICK.has(canal)) return { plataforma: 'kick', canal }
  return null
}
