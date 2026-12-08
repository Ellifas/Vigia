import { useEffect, useState } from 'react'
import { BellRing, Star } from 'lucide-react'
import type { AvisoMercado, Config, StatusGeral } from '@shared/types'
import { api } from '../api'
import { Sprite } from './PvP'

const preco = (v: number, moeda?: string) => `${Math.round(v).toLocaleString('pt-BR')} ${moeda === 'orb' ? '💎' : '🪙'}`

export function Mercado({ cfg, geral, salvar }: { cfg: Config; geral: StatusGeral; salvar: (c: Config) => void }) {
  const [avisos, setAvisos] = useState<AvisoMercado[]>([])
  const [filtro, setFiltro] = useState<'todos' | 'caiu'>('todos')
  useEffect(() => {
    void api.obterAvisosMercado().then(setAvisos)
    return api.aoAvisoMercado((novos) => setAvisos((l) => [...l, ...novos].slice(-500)))
  }, [])

  const nomeConta = (id: string) => cfg.contas.find((c) => c.id === id)?.nome ?? '?'
  const m = cfg.mercado
  const lista = [...avisos].reverse().filter((a) => filtro === 'todos' || a.direcao === 'caiu')

  return (
    <div className="pagina-interna">
      <div className="cabecalho">
        <div>
          <h1>Radar de mercado</h1>
          <p>Avisa quando um anúncio que você favoritou muda de preço, mesmo com o mercado fechado. Não compra nem envia nada ao jogo.</p>
        </div>
      </div>

      <section className="cartao">
        <h2>
          <Star size={15} style={{ verticalAlign: -2 }} /> Como vigiar um item ou Pokémon
        </h2>
        <p className="dica">
          No mercado do jogo, marque o anúncio com ★ (favorito) em qualquer conta aberta no Vigia. O servidor avisa essa conta quando o preço muda, e o Vigia repassa para o
          Windows, Discord ou Telegram.
        </p>
        <div className="linha-opcoes">
          <label className="chave">
            <input type="checkbox" checked={m.alertarQuedas} onChange={(e) => salvar({ ...cfg, mercado: { ...m, alertarQuedas: e.target.checked } })} />
            <i />
            <span>Alertar quedas de pelo menos</span>
          </label>
          <span>
            <input
              className="numero num"
              type="number"
              min={0}
              max={99}
              value={m.quedaMinimaPct}
              onChange={(e) => salvar({ ...cfg, mercado: { ...m, quedaMinimaPct: Math.min(99, Math.max(0, Number(e.target.value) || 0)) } })}
            />
            %
          </span>
          <label className="chave">
            <input type="checkbox" checked={m.alertarAltas} onChange={(e) => salvar({ ...cfg, mercado: { ...m, alertarAltas: e.target.checked } })} />
            <i />
            <span>Alertar também altas e trocas de moeda</span>
          </label>
        </div>
      </section>

      <section className="cartao">
        <div className="cabecalho" style={{ marginBottom: 8, alignItems: 'center' }}>
          <h2 style={{ margin: 0 }}>
            <BellRing size={15} style={{ verticalAlign: -2 }} /> Avisos recebidos
          </h2>
          <span className="espaco" />
          <div className="segmentos">
            <button className={filtro === 'todos' ? 'ativo' : ''} onClick={() => setFiltro('todos')}>
              Todos
            </button>
            <button className={filtro === 'caiu' ? 'ativo' : ''} onClick={() => setFiltro('caiu')}>
              Só quedas
            </button>
          </div>
        </div>
        {lista.length === 0 ? (
          <p className="dica">Nenhum aviso ainda. Eles aparecem aqui assim que o jogo mandar o primeiro.</p>
        ) : (
          <table className="tabela selecionavel">
            <thead>
              <tr>
                <th>Quando</th>
                <th>Anúncio</th>
                <th>Antes</th>
                <th>Agora</th>
                <th>Variação</th>
                <th>Conta</th>
              </tr>
            </thead>
            <tbody>
              {lista.map((a, i) => (
                <tr key={i} className={`aviso-${a.direcao}`}>
                  <td className="num">
                    {new Date(a.em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
                    {a.enquantoFora && <small> (fora)</small>}
                  </td>
                  <td>
                    {(a.looktype || a.speciesId) && <Sprite looktype={a.looktype} speciesId={a.speciesId} tam={28} />} {a.nome}
                    {a.shiny && ' ✨'}
                    {a.nivel ? <small> nv {a.nivel}</small> : null}
                  </td>
                  <td className="num t3">
                    <s>{preco(a.precoAntes, a.moedaAntes)}</s>
                  </td>
                  <td className="num">
                    <b>{preco(a.preco, a.moeda)}</b>
                  </td>
                  <td className="variacao num">
                    {a.direcao === 'caiu' ? '▼' : a.direcao === 'subiu' ? '▲' : '⇄'} {a.pct != null ? `${a.pct > 0 ? '+' : ''}${a.pct}%` : ''}
                  </td>
                  <td>{nomeConta(a.contaId)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="cartao">
        <h2>Leitura automática do jogo</h2>
        <p className="dica">
          O Vigia já reconheceu <b className="num">{geral.tiposDeMensagem}</b> tipos de mensagem do jogo, sozinho, enquanto as contas rodam (token, senha e e-mail são
          apagados antes de salvar). Com elas virão as próximas leituras: ofertas abaixo da média de 7 dias, o seu time/box e o histórico do PvP.
        </p>
      </section>
    </div>
  )
}
