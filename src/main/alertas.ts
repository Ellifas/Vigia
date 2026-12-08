import { Notification, net } from 'electron'
import type { Config } from '@shared/types'

// Evita spam: a mesma chave de alerta só dispara de novo depois de 10 minutos.
const ultimos = new Map<string, number>()
const JANELA_MS = 10 * 60_000

export interface Alerta {
  titulo: string
  texto: string
  chave?: string
  urgente?: boolean
}

export async function alertar(cfg: Config, a: Alerta, tocarSom: () => void): Promise<string[]> {
  const chave = a.chave ?? `${a.titulo}|${a.texto}`
  const agora = Date.now()
  if ((ultimos.get(chave) ?? 0) + JANELA_MS > agora) return []
  ultimos.set(chave, agora)

  const feitos: string[] = []
  const erros: string[] = []

  if (cfg.alertas.windows && Notification.isSupported()) {
    new Notification({ title: a.titulo, body: a.texto, urgency: a.urgente ? 'critical' : 'normal', silent: true }).show()
    feitos.push('Windows')
  }
  if (cfg.alertas.som) {
    tocarSom()
    feitos.push('som')
  }
  if (cfg.alertas.discordWebhook.trim()) {
    try {
      const r = await net.fetch(cfg.alertas.discordWebhook.trim(), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'Vigia', content: `**${a.titulo}**\n${a.texto}` }),
      })
      if (r.ok) feitos.push('Discord')
      else erros.push(`Discord HTTP ${r.status}`)
    } catch (e) {
      erros.push(`Discord: ${(e as Error).message}`)
    }
  }
  if (cfg.alertas.telegramToken.trim() && cfg.alertas.telegramChatId.trim()) {
    try {
      const r = await net.fetch(`https://api.telegram.org/bot${cfg.alertas.telegramToken.trim()}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: cfg.alertas.telegramChatId.trim(), text: `${a.titulo}\n${a.texto}` }),
      })
      if (r.ok) feitos.push('Telegram')
      else erros.push(`Telegram HTTP ${r.status}`)
    } catch (e) {
      erros.push(`Telegram: ${(e as Error).message}`)
    }
  }
  return [...feitos, ...erros.map((e) => `ERRO ${e}`)]
}

export function limparAntiSpam() {
  ultimos.clear()
}
