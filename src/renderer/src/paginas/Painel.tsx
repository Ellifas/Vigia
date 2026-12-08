import { useEffect, useState } from 'react'
import { Activity, Cpu, Gamepad2, MemoryStick, Radio } from 'lucide-react'
import type { Config, EstatisticaDia, Evento, StatusGeral } from '@shared/types'
import { api, atras, duracao } from '../api'
import { Selo } from './Contas'

export function Painel(props: { cfg: Config; geral: StatusGeral; eventos: Evento[] }) {
  const [stats, setStats] = useState<Record<string, EstatisticaDia[]>>({})
  useEffect(() => {
    const ler = () => void api.obterEstatisticas().then(setStats)
    ler()
    const t = setInterval(ler, 10_000)
    return () => clearInterval(t)
  }, [])

  const g = props.geral
  const nomeDe = (id?: string) => props.cfg.contas.find((c) => c.id === id)?.nome ?? ''
  const ativas = props.cfg.contas.filter((c) => c.ativa)
  const rodando = ativas.filter((c) => g.contas[c.id]?.estado === 'ok').length
  const livesAtivas = props.cfg.lives.filter((l) => l.ativa)
  const livesTocando = livesAtivas.filter((l) => g.lives[l.id]?.estado === 'tocando').length
  const quedasHoje = ativas.reduce((s, c) => s + ((stats[c.id] ?? []).at(-1)?.quedas ?? 0), 0)

  return (
    <div className="pagina-interna">
      <div className="cabecalho">
        <div>
          <h1>Painel</h1>
          <p>Como estão as contas e quanto o Vigia está gastando do seu PC.</p>
        </div>
      </div>

      <div className="kpis">
        <div className="kpi">
          <span>
            <Gamepad2 size={14} /> Contas rodando
          </span>
          <b>
            {rodando}/{ativas.length}
          </b>
          <small>{quedasHoje} quedas hoje</small>
        </div>
        <div className="kpi">
          <span>
            <Radio size={14} /> Lives tocando
          </span>
          <b>
            {livesTocando}/{livesAtivas.length}
          </b>
          <small>pontos acumulando</small>
        </div>
        <div className="kpi">
          <span>
            <MemoryStick size={14} /> Memória
          </span>
          <b>{(g.memoriaTotalMB / 1024).toFixed(1)} GB</b>
          <small>Vigia inteiro</small>
        </div>
        <div className="kpi">
          <span>
            <Cpu size={14} /> CPU
          </span>
          <b>{Math.round(g.cpuTotal)}%</b>
          <small>{props.cfg.desempenho.ativo ? 'modo desempenho ligado' : 'modo desempenho desligado'}</small>
        </div>
        <div className="kpi" title="Tipos de mensagem do jogo que o Vigia já reconheceu automaticamente">
          <span>
            <Activity size={14} /> Leitura do jogo
          </span>
          <b>{g.tiposDeMensagem}</b>
          <small>tipos de mensagem vistos</small>
        </div>
      </div>

      <h2>Contas</h2>
      <div className="cartoes">
        {props.cfg.contas.map((c) => {
          const s = g.contas[c.id]
          const dias = stats[c.id] ?? []
          const hoje = dias[dias.length - 1]
          const semana = dias.slice(-7)
          return (
            <div key={c.id} className="cartao-conta">
              <div className="topo">
                <strong>{c.nome}</strong>
                <Selo s={s} />
              </div>
              {s?.motivo && <p className={s.estado === "carregando" ? "dica" : "motivo"} style={{ marginBottom: 10 }}>{s.motivo}</p>}
              <dl>
                <dt>Online hoje</dt>
                <dd>{duracao(hoje?.segundosOnline ?? 0)}</dd>
                <dt>Online 7 dias</dt>
                <dd>{duracao(semana.reduce((t, d) => t + d.segundosOnline, 0))}</dd>
                <dt>Quedas / recuperou sozinha</dt>
                <dd>
                  {hoje?.quedas ?? 0} / {hoje?.recuperadasSozinho ?? 0}
                </dd>
                <dt>Último dado do jogo</dt>
                <dd>{atras(s?.ultimoFrameEm)}</dd>
                <dt>Memória · CPU</dt>
                <dd>
                  {s?.memoriaMB ?? '—'} MB · {s?.cpu ?? '—'}%
                </dd>
              </dl>
              <div className="barras" title="Horas online por dia (últimos 14 dias)">
                {dias.slice(-14).map((d) => (
                  <i key={d.data} style={{ height: `${Math.max(4, Math.min(100, (d.segundosOnline / 86400) * 100))}%` }} title={`${d.data}: ${duracao(d.segundosOnline)}, ${d.quedas} quedas`} />
                ))}
              </div>
            </div>
          )
        })}
      </div>

      <h2>Eventos</h2>
      <ul className="eventos selecionavel">
        {[...props.eventos].reverse().slice(0, 200).map((e, i) => (
          <li key={i} className={e.nivel}>
            <time>{new Date(e.em).toLocaleTimeString('pt-BR')}</time>
            {e.contaId && <b>{nomeDe(e.contaId)}</b>}
            <span>{e.texto}</span>
          </li>
        ))}
        {!props.eventos.length && <li className="t3">Nada aconteceu ainda.</li>}
      </ul>
    </div>
  )
}
