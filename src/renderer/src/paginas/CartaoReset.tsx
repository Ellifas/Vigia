import { useState } from 'react'
import { Plus, RotateCcw, X } from 'lucide-react'
import type { Config, EstadoReset } from '@shared/types'
import { api } from '../api'

type Reset = Config['reset']

/** Ajustes → Reset das páginas: horários, o que entra no reset, limite de memória e o botão "Resetar agora". */
export function CartaoReset(props: { valor: Reset; mudar: (r: Reset) => void; estado?: EstadoReset }) {
  const r = props.valor
  const [msg, setMsg] = useState('')
  const [novo, setNovo] = useState('12:00')
  const mudar = (p: Partial<Reset>) => props.mudar({ ...r, ...p })
  const horarios = [...r.horarios].sort()
  const st = props.estado

  const resetarAgora = async () => {
    setMsg(await api.resetarAgora())
    setTimeout(() => setMsg(''), 8000)
  }

  return (
    <section className="cartao">
      <div className="linha-reset">
        <div>
          <h2>Reset das páginas</h2>
          <p className="dica" style={{ margin: 0 }}>
            As páginas do jogo acumulam memória com o tempo (~60 a 150 MB por hora cada). Recarregar devolve essa memória. É uma página por
            vez, a cada 20 s, sem pico; as contas voltam sozinhas em segundos e seguem farmando.
          </p>
        </div>
        <button className="primario" onClick={() => void resetarAgora()} title="Recarrega agora todas as contas e lives abertas, uma por vez">
          <RotateCcw size={15} /> Resetar agora
        </button>
      </div>
      {(msg || st?.naFila) && <p className="dica destaque-reset">{msg || `${st?.naFila} página(s) na fila para recarregar…`}</p>}

      <div className="pilha" style={{ marginTop: 12 }}>
        <div>
          <span className="rotulo-reset">Horários do reset automático</span>
          <div className="horarios-reset">
            {horarios.map((h) => (
              <span key={h} className="chip-horario">
                {h}
                <button title={`Tirar ${h}`} onClick={() => mudar({ horarios: r.horarios.filter((x) => x !== h) })}>
                  <X size={12} />
                </button>
              </span>
            ))}
            {!horarios.length && <span className="t3">Nenhum horário: só reseta pelo botão ou pelo limite de memória.</span>}
            <span className="novo-horario">
              <input type="time" value={novo} onChange={(e) => setNovo(e.target.value)} />
              <button className="fantasma" disabled={!novo || r.horarios.includes(novo)} onClick={() => mudar({ horarios: [...r.horarios, novo] })}>
                <Plus size={14} /> Adicionar
              </button>
            </span>
          </div>
          {st?.proximo && <small className="t3">Próximo reset automático: {st.proximo} (depois de salvar).</small>}
        </div>

        <div className="checks-reset">
          <label>
            <input type="checkbox" checked={r.contas} onChange={(e) => mudar({ contas: e.target.checked })} /> Contas do jogo
          </label>
          <label>
            <input type="checkbox" checked={r.lives} onChange={(e) => mudar({ lives: e.target.checked })} /> Lives
          </label>
        </div>

        <div className="linha-campos">
          <label className="campo curto">
            <span>Limite por conta (MB)</span>
            <input type="number" min={0} step={50} value={r.limiteMBConta} onChange={(e) => mudar({ limiteMBConta: Math.max(0, Number(e.target.value) || 0) })} />
          </label>
          <label className="campo curto">
            <span>Limite por live (MB)</span>
            <input type="number" min={0} step={50} value={r.limiteMBLive} onChange={(e) => mudar({ limiteMBLive: Math.max(0, Number(e.target.value) || 0) })} />
          </label>
        </div>
        <p className="dica" style={{ margin: 0 }}>
          Passou do limite: recarrega só aquela página, na hora (no máximo uma vez a cada 30 min). 0 desliga. Uma conta costuma começar com
          ~300 MB e uma live da Twitch fica em ~430 MB.
        </p>
      </div>
    </section>
  )
}
