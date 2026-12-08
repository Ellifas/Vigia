import { Bot, Send, Square, Trash2 } from 'lucide-react'
import { Fragment, useEffect, useRef, useState } from 'react'
import type { MensagemAgente } from '@shared/types'
import { api } from '../api'

const SUGESTOES = [
  'Mega Blastoise shiny, nota 6,1, nível 3569, potência 2, refino 4, por 19.500 gemas. Tá bom?',
  'Quais as melhores oportunidades no mercado agora?',
  'O que vale a pena comprar para subir no PvP, olhando os pokémons que eu já tenho?',
  'Analisa as vitórias e derrotas do meu time no PvP: o que devemos melhorar?',
  'Contra quais pokémons e times a gente mais perde, e como virar?',
]

// Negrito (**x**) e quebras de linha: o suficiente para as respostas do agente.
function Texto({ t }: { t: string }) {
  return (
    <>
      {t.split('\n').map((linha, i) => (
        <Fragment key={i}>
          {i > 0 && <br />}
          {linha.split(/(\*\*[^*]+\*\*)/g).map((p, j) => (p.startsWith('**') && p.endsWith('**') ? <b key={j}>{p.slice(2, -2)}</b> : <Fragment key={j}>{p}</Fragment>))}
        </Fragment>
      ))}
    </>
  )
}

export function Agente() {
  const [msgs, setMsgs] = useState<MensagemAgente[]>([])
  const [texto, setTexto] = useState('')
  const [rodando, setRodando] = useState(false)
  const [passo, setPasso] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [temChave, setTemChave] = useState<boolean | null>(null) // Claude Code instalado
  const fim = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void api.agenteConversa().then(setMsgs)
    void api.agentePronto().then(setTemChave)
    return api.aoAgente((e) => {
      if (e.tipo === 'texto') {
        setPasso(null)
        setMsgs((l) => {
          const u = l[l.length - 1]
          if (u?.papel === 'agente') return [...l.slice(0, -1), { ...u, texto: u.texto + e.texto }]
          return [...l, { papel: 'agente', texto: e.texto }]
        })
      } else if (e.tipo === 'ferramenta') setPasso(e.texto)
      else if (e.tipo === 'nova-volta')
        // Separa o texto de antes das consultas do que vem depois.
        setMsgs((l) => (l[l.length - 1]?.papel === 'agente' ? [...l, { papel: 'agente', texto: '' }] : l))
      else if (e.tipo === 'erro') {
        setErro(e.texto)
        setRodando(false)
        setPasso(null)
        void api.agenteConversa().then(setMsgs) // a pergunta que falhou sai do histórico
      } else if (e.tipo === 'fim') {
        setRodando(false)
        setPasso(null)
        void api.agenteConversa().then(setMsgs) // versão final, limpa (sem os pedaços do streaming)
      }
    })
  }, [])

  // Chaves: no Chromium novo o scrollIntoView devolve uma Promise, e o React a trataria como função de limpeza.
  useEffect(() => {
    void fim.current?.scrollIntoView({ block: 'end' })
  }, [msgs, passo])

  const enviar = (t = texto) => {
    const q = t.trim()
    if (!q || rodando) return
    setErro(null)
    setTexto('')
    setRodando(true)
    setPasso('Pensando…')
    setMsgs((l) => [...l, { papel: 'usuario', texto: q }])
    void api.agentePerguntar(q)
  }

  return (
    <div className="agente">
      <div className="barra">
        <span className="titulo-barra">
          <Bot size={17} style={{ verticalAlign: -3 }} /> Agente de compras e PvP
        </span>
        <span className="dica">Bate o preço contra os anúncios e as vendas que as suas contas viram, e analisa as suas vitórias e derrotas no PvP. Usa a sua assinatura do Claude. Só analisa: quem compra é você.</span>
        <span className="espaco" />
        <button className="fantasma" disabled={rodando || !msgs.length} onClick={() => void api.agenteLimpar().then(() => setMsgs([]))}>
          <Trash2 size={15} /> Nova conversa
        </button>
      </div>

      {temChave === false && (
        <div className="agente-chave">
          <b>Não achei o Claude Code neste PC</b>
          <p>O agente usa o Claude Code instalado aqui, com a sua assinatura do Claude (sem custo extra). Instale e faça login nele, depois reabra o Vigia.</p>
        </div>
      )}

      <div className="agente-conversa">
        {!msgs.length && (
          <div className="agente-vazio">
            <Bot size={36} strokeWidth={1.5} />
            <p>Cole um anúncio (nome, nota, nível, preço) ou pergunte sobre o mercado, o meta e o seu PvP.</p>
            <div className="sugestoes">
              {SUGESTOES.map((s) => (
                <button key={s} className="fantasma" onClick={() => enviar(s)} disabled={rodando || !temChave}>
                  {s}
                </button>
              ))}
            </div>
            <small className="t3">Os preços vêm do que as suas contas já viram no mercado. Quanto mais você navega no mercado (espécies, histórico de vendas), melhor ele fica.</small>
          </div>
        )}
        {msgs
          .filter((m) => m.texto)
          .map((m, i) => (
            <div key={i} className={`bolha de-${m.papel}`}>
              <Texto t={m.texto} />
            </div>
          ))}
        {passo && <div className="agente-passo girando-texto">{passo}</div>}
        {erro && <div className="agente-erro">{erro}</div>}
        <div ref={fim} />
      </div>

      <div className="agente-entrada">
        <textarea
          rows={2}
          placeholder="Pergunte sobre um preço, um pokémon ou o meta… (Enter envia, Shift+Enter quebra linha)"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              enviar()
            }
          }}
          disabled={!temChave}
        />
        {rodando ? (
          <button className="fantasma" onClick={() => void api.agenteParar()} title="Parar">
            <Square size={16} />
          </button>
        ) : (
          <button className="primario" onClick={() => enviar()} disabled={!texto.trim() || !temChave}>
            <Send size={16} />
          </button>
        )}
      </div>
    </div>
  )
}
