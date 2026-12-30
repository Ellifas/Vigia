import { contextBridge, ipcRenderer } from 'electron'
import type { ApiVigia } from '@shared/types'

const ouvir = (canal: string) => (cb: (d: any) => void) => {
  const f = (_e: unknown, d: any) => cb(d)
  ipcRenderer.on(canal, f)
  return () => ipcRenderer.removeListener(canal, f)
}

const api: ApiVigia & { aoSom: (cb: () => void) => () => void } = {
  obterConfig: () => ipcRenderer.invoke('config:obter'),
  salvarConfig: (c) => ipcRenderer.invoke('config:salvar', c),
  registrarWebview: (tipo, id, wcId) => ipcRenderer.invoke('webview:registrar', tipo, id, wcId),
  recarregarConta: (id) => ipcRenderer.invoke('conta:recarregar', id),
  votarConta: (id) => ipcRenderer.invoke('conta:votar', id),
  recarregarLive: (id) => ipcRenderer.invoke('live:recarregar', id),
  capturarConta: (id) => ipcRenderer.invoke('conta:capturar', id),
  abrirLoginLive: (p) => ipcRenderer.invoke('live:login', p),
  abrirPastaDados: () => ipcRenderer.invoke('dados:abrir'),
  obterEstatisticas: () => ipcRenderer.invoke('estatisticas:obter'),
  obterEventos: () => ipcRenderer.invoke('eventos:obter'),
  obterMeta: (forcar) => ipcRenderer.invoke('meta:obter', forcar),
  obterPvpContas: () => ipcRenderer.invoke('pvp:contas'),
  obterMeusPokemons: () => ipcRenderer.invoke('calculadora:meusPokemons'),
  obterEspeciesObservadas: () => ipcRenderer.invoke('calculadora:especies'),
  avaliarMercado: (alvo) => ipcRenderer.invoke('calculadora:avaliar', alvo),
  buscarHistoricoMercado: (alvo) => ipcRenderer.invoke('calculadora:buscarHistorico', alvo),
  aoMercadoAtualizado: ouvir('mercado-atualizado'),
  calcCarregar: (forcar) => ipcRenderer.invoke('calc:carregar', forcar),
  calcEspecies: () => ipcRenderer.invoke('calc:especies'),
  calcLerFicha: (texto) => ipcRenderer.invoke('calc:lerFicha', texto),
  calcSimular: (pk) => ipcRenderer.invoke('calc:simular', pk),
  calcPreco: (pk) => ipcRenderer.invoke('calc:preco', pk),
  calcComparar: (pedido) => ipcRenderer.invoke('calc:comparar', pedido),
  huntCarregar: (forcar) => ipcRenderer.invoke('hunt:carregar', forcar),
  huntAnalisar: (pedido) => ipcRenderer.invoke('hunt:analisar', pedido),
  huntContas: () => ipcRenderer.invoke('hunt:contas'),
  testarAlerta: () => ipcRenderer.invoke('alerta:testar'),
  resetarAgora: () => ipcRenderer.invoke('reset:agora'),
  procurarAtualizacao: () => ipcRenderer.invoke('atualizacao:procurar'),
  instalarAtualizacao: () => ipcRenderer.invoke('atualizacao:instalar'),
  obterAvisosMercado: () => ipcRenderer.invoke('mercado:avisos'),
  aoAvisoMercado: ouvir('aviso-mercado'),
  aoStatus: ouvir('status'),
  aoEvento: ouvir('evento'),
  aoJanelaVisivel: ouvir('janela-visivel'),
  aoJanelaFocada: ouvir('janela-focada'),
  aoConfig: ouvir('config'),
  aoAbrirLive: ouvir('abrir-live'),
  checarLiveAgora: (id) => ipcRenderer.invoke('live:checar', id),
  agentePerguntar: (t) => ipcRenderer.invoke('agente:perguntar', t),
  agenteParar: () => ipcRenderer.invoke('agente:parar'),
  agenteLimpar: () => ipcRenderer.invoke('agente:limpar'),
  agenteConversa: () => ipcRenderer.invoke('agente:conversa'),
  agentePronto: () => ipcRenderer.invoke('agente:pronto'),
  aoAgente: ouvir('agente'),
  abrirChatDaLive: (id) => ipcRenderer.invoke('live:chat', id),
  importarDoIdleDeck: () => ipcRenderer.invoke('lives:idledeck'),
  aoSom: ouvir('tocar-som'),
  aoConfirmarFechar: ouvir('confirmar-fechar'),
  responderFechar: (acao, naoMostrarMais) => ipcRenderer.invoke('janela:responderFechar', acao, naoMostrarMais),
}

contextBridge.exposeInMainWorld('vigia', api)
