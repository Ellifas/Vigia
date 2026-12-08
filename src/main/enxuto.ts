import { session } from 'electron'

// Lives mais leves. Medido em dez/2026: cada página da Twitch abre dezenas de iframes de anúncio e de rastreamento
// (amazon-adsystem e a cadeia de "cookie sync": pubmatic, doubleclick, sharethrough, gumgum, openx...). Cada iframe de
// outro site vira um processo próprio de ~145 MB: com 6 lives eram ~45 processos (~6 GB de memória contada).
// Aqui, só nas sessões das lives:
//  - iframe só abre se for da Twitch/Kick ou de login/captcha (Google, Cloudflare, Arkose, hCaptcha);
//  - scripts e pedidos dos servidores de anúncio conhecidos são cancelados.
// O vídeo, os pontos do canal, o baú e o chat são da própria Twitch/Kick e continuam iguais.

const IFRAME_PERMITIDO = [
  'twitch.tv', // inclui player.twitch.tv, www.twitch.tv, passport/id.twitch.tv
  'kick.com', // inclui player.kick.com
  'google.com',
  'gstatic.com',
  'recaptcha.net',
  'cloudflare.com', // challenges.cloudflare.com (captcha da Kick)
  'arkoselabs.com', // captcha do login da Twitch
  'hcaptcha.com',
  'youtube.com', // vídeos embutidos em painéis, raros
]

const ANUNCIO = [
  'amazon-adsystem.com',
  'doubleclick.net',
  'googlesyndication.com',
  'googletagservices.com',
  'adnxs.com',
  'pubmatic.com',
  'rubiconproject.com',
  'casalemedia.com',
  'openx.net',
  'sharethrough.com',
  'gumgum.com',
  'criteo.com',
  'criteo.net',
  'adform.net',
  'smartadserver.com',
  'lijit.com',
  'sonobi.com',
  'scorecardresearch.com',
  'quantserve.com',
  'presage.io',
  'inmobi.com',
  'kargo.com',
  'seedtag.com',
  'smaato.net',
  'turn.com',
  'fwmrm.net',
  'adkernel.com',
  'openwebmp.com',
  'a-mo.net',
  'onetag-sys.com',
  'yellowblue.io',
  'loopme.me',
  'tynt.com',
  'ext-twitch.tv', // extensões dos canais (painéis/overlays de terceiros): não contam para os pontos
]

const doDominio = (host: string, lista: string[]) => lista.some((d) => host === d || host.endsWith('.' + d))

export const bloqueados = { iframes: 0, anuncios: 0 }

export function enxugarSessoesDasLives(particoes: string[]) {
  for (const p of particoes)
    session.fromPartition(p).webRequest.onBeforeRequest((d, cb) => {
      let host = ''
      try {
        host = new URL(d.url).hostname
      } catch {
        return cb({})
      }
      if (doDominio(host, ANUNCIO)) {
        bloqueados.anuncios++
        return cb({ cancel: true })
      }
      if (d.resourceType === 'subFrame' && /^https?:/.test(d.url) && !doDominio(host, IFRAME_PERMITIDO)) {
        bloqueados.iframes++
        return cb({ cancel: true })
      }
      cb({})
    })
}
