import type { ApiVigia } from '@shared/types'

declare global {
  interface Window {
    vigia: ApiVigia & { aoSom: (cb: () => void) => () => void }
  }
}

export const api = window.vigia

export const novoId = () => Math.random().toString(36).slice(2, 10)

export function tocarSom() {
  try {
    const ctx = new AudioContext()
    const notas = [880, 660, 880]
    notas.forEach((f, i) => {
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      o.frequency.value = f
      o.type = 'triangle'
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.18)
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + i * 0.18 + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.18 + 0.16)
      o.connect(g).connect(ctx.destination)
      o.start(ctx.currentTime + i * 0.18)
      o.stop(ctx.currentTime + i * 0.18 + 0.17)
    })
    setTimeout(() => void ctx.close(), 1000)
  } catch {
    /* sem áudio */
  }
}

export const duracao = (s: number) => {
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h ? `${h}h ${String(m).padStart(2, '0')}min` : `${m}min`
}

export const atras = (t?: number) => {
  if (!t) return '—'
  const s = Math.round((Date.now() - t) / 1000)
  if (s < 60) return `${s}s atrás`
  if (s < 3600) return `${Math.floor(s / 60)}min atrás`
  return `${Math.floor(s / 3600)}h atrás`
}
