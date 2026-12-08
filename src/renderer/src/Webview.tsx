import { useEffect, useRef } from 'react'
import { api } from './api'

// <webview> do Electron. Montado UMA vez por conta/live: trocar layout só mexe no CSS,
// nunca desmonta (desmontar recarregaria o jogo).
// encaixar: o conteúdo é desenhado como se a tela tivesse pelo menos esse tamanho e encolhido (zoom) para
// caber no quadro. Assim, em janela pequena o jogo diminui inteiro em vez de cortar e ganhar barras de rolagem.
export function Webview(props: {
  tipo: 'conta' | 'live'
  id: string
  src: string
  particao: string
  className?: string
  encaixar?: { largura: number; altura: number } | null
}) {
  const ref = useRef<HTMLElement | null>(null)
  const encaixar = useRef(props.encaixar)
  encaixar.current = props.encaixar
  const aplicar = useRef<() => void>(() => {})

  useEffect(() => {
    const el = ref.current as any
    if (!el) return
    let anexado = false
    let ultimo = 0
    aplicar.current = () => {
      if (!anexado) return
      const e = encaixar.current
      const { width, height } = el.getBoundingClientRect()
      if (!width || !height) return // escondido: mantém o zoom de antes
      const z = e ? Math.max(0.4, Math.min(1, width / e.largura, height / e.altura)) : 1
      if (Math.abs(z - ultimo) < 0.01) return
      ultimo = z
      try {
        el.setZoomFactor(z)
      } catch {
        /* ainda não anexado */
      }
    }
    const pronto = () => {
      anexado = true
      ultimo = 0 // a página nova começa sem o zoom: reaplica
      aplicar.current()
      try {
        void api.registrarWebview(props.tipo, props.id, el.getWebContentsId())
      } catch {
        /* ainda não anexado */
      }
    }
    // Enquanto você arrasta a borda da janela, só ajusta quando para (o jogo não fica se redesenhando a cada pixel).
    let t: ReturnType<typeof setTimeout> | undefined
    const obs = new ResizeObserver(() => {
      clearTimeout(t)
      t = setTimeout(() => aplicar.current(), 120)
    })
    obs.observe(el)
    el.addEventListener('dom-ready', pronto)
    return () => {
      clearTimeout(t)
      obs.disconnect()
      el.removeEventListener('dom-ready', pronto)
    }
  }, [props.tipo, props.id])

  // Ligar/desligar o encaixe reaplica na hora.
  const chave = props.encaixar ? `${props.encaixar.largura}x${props.encaixar.altura}` : ''
  useEffect(() => aplicar.current(), [chave])

  // O atributo partition só pode ser definido antes da primeira navegação, por isso vai no JSX inicial.
  return <webview ref={ref as any} src={props.src} partition={props.particao} className={props.className} />
}
