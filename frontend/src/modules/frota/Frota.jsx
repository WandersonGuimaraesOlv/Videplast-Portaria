import { useEffect, useMemo, useState } from 'react'
import { chamarApi, enviarJson } from '../../shared/lib/api.js'
import { agoraParaInputLocal, formatarDataHora, formatarDuracao, formatarNumero, inputLocalParaIso } from '../../shared/lib/formatadores.js'
import { comRegistradoPor } from '../../shared/lib/turno.js'
import MensagemStatus from '../../shared/components/MensagemStatus.jsx'
import Modal from '../../shared/components/Modal.jsx'
import CampoNfs, { separarNfs } from '../../shared/components/CampoNfs.jsx'

const ROTULO_FUNCAO = { porteiro: 'Porteiro', vigilante: 'Vigilante', gestor: 'Gestão' }

/** NFs de uma viagem/canhoto: aceita lista ou texto "123/456". */
function listaNfs(valor) {
  if (Array.isArray(valor)) return valor.map(String).filter(Boolean)
  return separarNfs(valor || '')
}

function RegistradoPor({ nome, funcao }) {
  if (!nome) return <span>—</span>
  return (
    <span>
      {nome}
      {funcao && ROTULO_FUNCAO[funcao] ? <small> ({ROTULO_FUNCAO[funcao]})</small> : null}
    </span>
  )
}

export default function Frota({
  usuario,
  versao,
  onMudou,
  abrirSaidaInicial = false,
  placaInicial = '',
  chegadaViagemInicial = null,
  aoConsumirAtalho,
}) {
  const [dados, setDados] = useState({ veiculos: [], motoristas: [], viagens: [], pendenciasMotorista: {} })
  const [carregando, setCarregando] = useState(true)
  const [carregouUmaVez, setCarregouUmaVez] = useState(false)
  const [erro, setErro] = useState('')
  const [avisoSucesso, setAvisoSucesso] = useState('')
  const [filtroVisao, setFiltroVisao] = useState('abertas')
  const [filtroPlaca, setFiltroPlaca] = useState('')
  const [busca, setBusca] = useState('')

  // Modal Nova Saída
  const [modalSaida, setModalSaida] = useState(false)
  const [formSaida, setFormSaida] = useState({
    placa: '',
    tipo_viagem: 'entrega',
    documento: '',
    numeros_nf: [],
    motorista_nome: '',
    cliente: '',
    destino: '',
    saida_local: '',
    km_saida: '',
    qtd_canhotos: 1,
    gerar_canhoto: true,
    divergencia_km_motivo: '',
    observacao: '',
  })
  const [erroModal, setErroModal] = useState('')
  const [salvando, setSalvando] = useState(false)

  // Modal Registrar Chegada (com conferência dos canhotos)
  const [viagemChegada, setViagemChegada] = useState(null)
  const [formChegada, setFormChegada] = useState({
    chegada_local: '',
    km_chegada: '',
    observacao: '',
    canhotos_observacao: '',
    qtd_canhotos_recebidos: '',
  })
  const [canhotoViagem, setCanhotoViagem] = useState(null) // { esperadas, jaEntregues, carregando, qtd }
  const [marcadas, setMarcadas] = useState([])
  const [extras, setExtras] = useState([])
  const [conferencia, setConferencia] = useState(null)

  // Expedição e leitura total só consultam
  const podeOperar = Boolean(usuario.gestor || usuario.operador)

  useEffect(() => {
    let ativo = true
    setCarregando(true)
    chamarApi('/frota').then((r) => {
      if (!ativo) return
      setCarregando(false)
      setCarregouUmaVez(true)
      if (r.sucesso) {
        setDados({
          veiculos: r.veiculos || [],
          motoristas: r.motoristas || [],
          viagens: r.viagens || [],
          pendenciasMotorista: r.pendenciasMotorista || {},
        })
        setErro('')
      } else {
        setErro(r.erro)
      }
    })
    return () => {
      ativo = false
    }
  }, [versao])

  // Atalho do painel / leitor USB: só abre depois que a frota carregou (senão a placa e o KM vêm vazios)
  useEffect(() => {
    if (!carregouUmaVez) return
    const temAtalho = abrirSaidaInicial || placaInicial || chegadaViagemInicial
    if (!temAtalho) return
    if (aoConsumirAtalho) aoConsumirAtalho()
    if (!podeOperar) {
      if (placaInicial) setFiltroPlaca(String(placaInicial).toUpperCase())
      return
    }
    const placa = String(placaInicial || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
    const viagemAberta = chegadaViagemInicial
      ? dados.viagens.find((v) => String(v.id) === String(chegadaViagemInicial) && v.status === 'aberta')
      : placa
        ? dados.viagens.find((v) => v.placa === placa && v.status === 'aberta')
        : null
    if (viagemAberta) {
      // placa bipada está na rua: o lançamento certo é a chegada
      abrirModalChegada(viagemAberta)
      return
    }
    if (placa && !dados.veiculos.some((v) => v.placa === placa)) {
      setErro(`A placa ${placa} não está no cadastro da frota interna. Se for de terceiro, lance no Pátio.`)
      return
    }
    if (abrirSaidaInicial || placa) abrirNovaSaida(placa)
  }, [carregouUmaVez, abrirSaidaInicial, placaInicial, chegadaViagemInicial, podeOperar])

  const veiculosDisponiveis = useMemo(
    () => dados.veiculos.filter((v) => v.situacao !== 'inativo' && v.situacao !== 'em_viagem'),
    [dados.veiculos]
  )

  function selecionarPlacaSaida(placaEscolhida) {
    const v = dados.veiculos.find((x) => x.placa === placaEscolhida)
    setFormSaida((ant) => ({
      ...ant,
      placa: placaEscolhida,
      // Placa sem KM anterior (0): campo vazio, para a guarita digitar o do hodômetro
      km_saida: v ? String(v.ultimo_km || '') : ant.km_saida,
      motorista_nome: v && v.motorista_padrao && !ant.motorista_nome ? v.motorista_padrao : ant.motorista_nome,
    }))
  }

  function abrirNovaSaida(placaPreSelecionada = '') {
    const escolhida = placaPreSelecionada || (veiculosDisponiveis[0] ? veiculosDisponiveis[0].placa : '')
    const v = dados.veiculos.find((x) => x.placa === escolhida)
    setErroModal('')
    setFormSaida({
      placa: escolhida,
      tipo_viagem: 'entrega',
      documento: '',
      numeros_nf: [],
      motorista_nome: v && v.motorista_padrao ? v.motorista_padrao : '',
      cliente: '',
      destino: '',
      saida_local: agoraParaInputLocal(),
      km_saida: v ? String(v.ultimo_km || '') : '',
      qtd_canhotos: 1,
      gerar_canhoto: true,
      divergencia_km_motivo: '',
      observacao: '',
    })
    setModalSaida(true)
  }

  function abrirModalChegada(viagem) {
    setErroModal('')
    setConferencia(null)
    setViagemChegada(viagem)
    setMarcadas([])
    setExtras([])
    setFormChegada({
      chegada_local: agoraParaInputLocal(),
      km_chegada: '',
      observacao: viagem.observacao || '',
      canhotos_observacao: '',
      qtd_canhotos_recebidos: '',
    })
    // NFs esperadas: do canhoto da viagem (GET /canhotos traz viagem_id, numeros_nf, numeros_nf_entregues, faltando)
    const daViagem = listaNfs(viagem.numeros_nf)
    setCanhotoViagem({ esperadas: daViagem, jaEntregues: [], carregando: true, qtd: null })
    chamarApi('/canhotos?status=pendentes').then((r) => {
      const c = r.sucesso ? (r.canhotos || []).find((x) => String(x.viagem_id) === String(viagem.id)) : null
      if (!c) {
        setCanhotoViagem({ esperadas: daViagem, jaEntregues: [], carregando: false, qtd: null })
        return
      }
      const entregues = listaNfs(c.numeros_nf_entregues)
      const todas = listaNfs(c.numeros_nf).length ? listaNfs(c.numeros_nf) : daViagem
      const faltando = Array.isArray(c.faltando) ? c.faltando.map(String) : todas.filter((n) => !entregues.includes(n))
      const qtdFaltando = todas.length ? null : Math.max(0, Number(c.qtd_total || 0) - Number(c.qtd_entregue || 0))
      setCanhotoViagem({
        esperadas: faltando,
        jaEntregues: entregues,
        carregando: false,
        qtd: qtdFaltando,
      })
      if (qtdFaltando) {
        setFormChegada((ant) => ({ ...ant, qtd_canhotos_recebidos: String(qtdFaltando) }))
      }
    })
  }

  function alternarMarcada(nf) {
    setMarcadas((m) => (m.includes(nf) ? m.filter((x) => x !== nf) : [...m, nf]))
  }

  /** NFs bipadas/digitadas na chegada: as esperadas viram marcadas, as outras ficam como extras. */
  function receberBipadas(lista) {
    const esperadas = (canhotoViagem && canhotoViagem.esperadas) || []
    const novasMarcadas = lista.filter((n) => esperadas.includes(n))
    if (novasMarcadas.length) setMarcadas((m) => [...new Set([...m, ...novasMarcadas])])
    setExtras(lista.filter((n) => !esperadas.includes(n)))
  }

  async function submeterSaida(e) {
    e.preventDefault()
    if (formSaida.tipo_viagem === 'entrega' && formSaida.numeros_nf.length === 0 && !formSaida.documento.trim()) {
      setErroModal('Entrega precisa de pelo menos 1 NF ou do DOC / SIGE.')
      return
    }
    setSalvando(true)
    setErroModal('')
    const r = await enviarJson(
      '/frota/viagens/saida',
      'POST',
      comRegistradoPor({
        ...formSaida,
        saida_em: inputLocalParaIso(formSaida.saida_local),
        km_saida: Number(formSaida.km_saida),
        qtd_canhotos: formSaida.numeros_nf.length || Number(formSaida.qtd_canhotos) || 1,
      })
    )
    setSalvando(false)
    if (!r.sucesso) {
      setErroModal(r.erro)
      return
    }
    setModalSaida(false)
    const nfs = formSaida.numeros_nf.length ? ` com ${formSaida.numeros_nf.length} NF(s)` : ''
    setAvisoSucesso(`Saída da placa ${r.viagem ? r.viagem.placa : formSaida.placa}${nfs} registrada com sucesso.`)
    onMudou()
  }

  async function submeterChegada(e) {
    e.preventDefault()
    if (!viagemChegada) return
    setSalvando(true)
    setErroModal('')
    const temConferenciaNfs = Boolean(canhotoViagem && (canhotoViagem.esperadas.length || marcadas.length || extras.length))
    const temConferenciaQtd = Boolean(
      canhotoViagem && canhotoViagem.qtd && !temConferenciaNfs && formChegada.qtd_canhotos_recebidos !== ''
    )
    const r = await enviarJson(
      `/frota/viagens/${viagemChegada.id}/chegada`,
      'POST',
      comRegistradoPor({
        chegada_em: inputLocalParaIso(formChegada.chegada_local),
        km_chegada: Number(formChegada.km_chegada),
        observacao: formChegada.observacao,
        ...(temConferenciaNfs ? { canhotos_recebidos: [...marcadas, ...extras] } : {}),
        ...(temConferenciaQtd ? { qtd_canhotos_recebidos: Number(formChegada.qtd_canhotos_recebidos) } : {}),
        canhotos_observacao: formChegada.canhotos_observacao,
      })
    )
    setSalvando(false)
    if (!r.sucesso) {
      setErroModal(r.erro)
      return
    }
    const km = r.viagem ? ` (${formatarNumero(r.viagem.km_rodados)} km rodados)` : ''
    setAvisoSucesso(`Chegada da placa ${viagemChegada.placa} gravada${km}.`)
    onMudou()
    if (r.conferencia) {
      setConferencia(r.conferencia) // o modal mostra o resultado da conferência
    } else {
      setViagemChegada(null)
    }
  }

  function fecharChegada() {
    setViagemChegada(null)
    setConferencia(null)
  }

  async function cancelarViagem(viagem) {
    const motivo = window.prompt(`Informe o motivo para cancelar o registro #${viagem.id} da placa ${viagem.placa}:`)
    if (!motivo) return
    const r = await enviarJson(`/frota/viagens/${viagem.id}/cancelar`, 'POST', comRegistradoPor({ motivo }))
    if (!r.sucesso) {
      setErro(r.erro)
      return
    }
    setAvisoSucesso(`Viagem #${viagem.id} cancelada.`)
    onMudou()
  }

  const veiculoSelecionado = dados.veiculos.find((v) => v.placa === formSaida.placa)
  const kmMenorQueAnterior =
    veiculoSelecionado && formSaida.km_saida !== '' && Number(formSaida.km_saida) < Number(veiculoSelecionado.ultimo_km)
  const canhotosFaltantesMotorista =
    dados.pendenciasMotorista[String(formSaida.motorista_nome || '').trim().toUpperCase()] || 0

  const viagensFiltradas = useMemo(() => {
    const termo = busca.trim().toUpperCase()
    return dados.viagens.filter((v) => {
      if (filtroVisao === 'abertas' && v.status !== 'aberta') return false
      if (filtroVisao === 'concluidas' && v.status !== 'concluida') return false
      if (filtroPlaca && v.placa !== filtroPlaca) return false
      if (termo) {
        const alvo = `${v.placa} ${v.documento} ${listaNfs(v.numeros_nf).join(' ')} ${v.motorista_nome} ${v.cliente} ${v.destino} ${
          v.registrado_por_nome || ''
        }`.toUpperCase()
        if (!alvo.includes(termo)) return false
      }
      return true
    })
  }, [dados.viagens, filtroVisao, filtroPlaca, busca])

  const previaKmRodados =
    viagemChegada && formChegada.km_chegada !== '' && Number(formChegada.km_chegada) >= viagemChegada.km_saida
      ? Number(formChegada.km_chegada) - viagemChegada.km_saida
      : null

  return (
    <section className="cartao">
      <div className="cabecalho-cartao">
        <div>
          <h2>Frota Interna — Controle de Veículos</h2>
          <p className="explicacao">
            {podeOperar
              ? 'Substitui as abas por placa da planilha. Puxa o último KM automaticamente, guarda as NFs que saíram e confere os canhotos na chegada.'
              : 'Consulta das viagens, KM e NFs da frota interna. Os lançamentos são feitos pela guarita.'}
          </p>
        </div>
        {podeOperar && (
          <button type="button" className="botao botao-primario" disabled={!carregouUmaVez} onClick={() => abrirNovaSaida('')}>
            + Nova Saída da Frota
          </button>
        )}
      </div>

      <MensagemStatus tipo="erro">{erro}</MensagemStatus>
      <MensagemStatus tipo="sucesso">{avisoSucesso}</MensagemStatus>

      <div className="resumos">
        <button
          type="button"
          className={`resumo-chip${filtroVisao === 'abertas' ? ' resumo-chip-ativo' : ''}`}
          onClick={() => setFiltroVisao('abertas')}
        >
          <strong>{dados.viagens.filter((v) => v.status === 'aberta').length}</strong>
          <span>Veículos na rua agora</span>
        </button>
        <button
          type="button"
          className={`resumo-chip${filtroVisao === 'patio' ? ' resumo-chip-ativo' : ''}`}
          onClick={() => setFiltroVisao('patio')}
        >
          <strong>{veiculosDisponiveis.length}</strong>
          <span>Veículos disponíveis no pátio</span>
        </button>
        <button
          type="button"
          className={`resumo-chip${filtroVisao === 'concluidas' ? ' resumo-chip-ativo' : ''}`}
          onClick={() => setFiltroVisao('concluidas')}
        >
          <strong>{dados.viagens.filter((v) => v.status === 'concluida').length}</strong>
          <span>Viagens concluídas</span>
        </button>
        <button
          type="button"
          className={`resumo-chip${filtroVisao === 'todas' ? ' resumo-chip-ativo' : ''}`}
          onClick={() => setFiltroVisao('todas')}
        >
          <strong>{dados.viagens.length}</strong>
          <span>Histórico completo</span>
        </button>
      </div>

      {filtroVisao === 'patio' ? (
        <div className="tabela-rolagem">
          <table className="tabela-itens">
            <thead>
              <tr>
                <th>Placa</th>
                <th>Descrição / Tipo</th>
                <th>Último KM Registrado</th>
                <th>Motorista Padrão</th>
                {podeOperar && <th>Ação Rápida</th>}
              </tr>
            </thead>
            <tbody>
              {veiculosDisponiveis.length === 0 && (
                <tr>
                  <td colSpan={podeOperar ? 5 : 4} className="vazio">Nenhum veículo disponível no pátio neste momento.</td>
                </tr>
              )}
              {veiculosDisponiveis.map((v) => (
                <tr key={v.placa}>
                  <td data-rotulo="Placa" className="celula-destaque">
                    <span className="placa-badge">{v.placa}</span>
                  </td>
                  <td data-rotulo="Veículo">{v.descricao || v.tipo}</td>
                  <td data-rotulo="Último KM" className="codigo">{formatarNumero(v.ultimo_km)} km</td>
                  <td data-rotulo="Motorista Padrão">{v.motorista_padrao || '—'}</td>
                  {podeOperar && (
                    <td data-rotulo="Ação">
                      <button type="button" className="botao botao-primario botao-pequeno" onClick={() => abrirNovaSaida(v.placa)}>
                        Liberar Saída
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <div className="filtros">
            <label className="campo campo-curto">
              Placa
              <select value={filtroPlaca} onChange={(e) => setFiltroPlaca(e.target.value)}>
                <option value="">Todas as placas ({dados.veiculos.length})</option>
                {dados.veiculos.map((v) => (
                  <option key={v.placa} value={v.placa}>
                    {v.placa} {v.situacao === 'em_viagem' ? '(Na rua)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="campo campo-busca">
              Buscar por Doc / Motorista / Cliente / Destino
              <input
                type="search"
                placeholder="Ex.: 147417, SIGE, BRF, RIO VERDE..."
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
              />
            </label>
          </div>

          {carregando ? (
            <p className="vazio">Carregando movimentações da frota...</p>
          ) : viagensFiltradas.length === 0 ? (
            <p className="vazio">Nenhuma viagem encontrada para este filtro.</p>
          ) : (
            <div className="tabela-rolagem">
              <table className="tabela-itens">
                <thead>
                  <tr>
                    <th>Placa / Doc</th>
                    <th>Motorista</th>
                    <th>Cliente / Destino</th>
                    <th>Saída / Chegada</th>
                    <th>KM (Saída → Chegada)</th>
                    <th>Rodado / Tempo</th>
                    <th>Registrado por</th>
                    {podeOperar && <th>Ações</th>}
                  </tr>
                </thead>
                <tbody>
                  {viagensFiltradas.map((v) => {
                    const nfs = listaNfs(v.numeros_nf)
                    return (
                    <tr key={v.id}>
                      <td data-rotulo="Placa / Doc" className="celula-destaque">
                        <div className="acoes">
                          <span className="placa-badge">{v.placa}</span>
                          {v.documento ? <span className="selo selo-info">DOC {v.documento}</span> : null}
                          {nfs.length > 0 && (
                            <span className="selo selo-info" title={nfs.join(', ')}>
                              NF {nfs.length > 3 ? `${nfs.slice(0, 3).join(', ')} +${nfs.length - 3}` : nfs.join(', ')}
                            </span>
                          )}
                          {!v.documento && nfs.length === 0 && <span className="selo">{v.tipo_viagem}</span>}
                        </div>
                      </td>
                      <td data-rotulo="Motorista">
                        <div className="duas-linhas">
                          <strong>{v.motorista_nome}</strong>
                          <small>Portaria: {v.portaria_saida || '—'}</small>
                        </div>
                      </td>
                      <td data-rotulo="Cliente / Destino">
                        <div className="duas-linhas">
                          <strong>{v.cliente}</strong>
                          <small>{v.destino}</small>
                        </div>
                      </td>
                      <td data-rotulo="Saída / Chegada">
                        <div className="duas-linhas">
                          <span>Saída: {formatarDataHora(v.saida_em)}</span>
                          <small>Chegada: {v.chegada_em ? formatarDataHora(v.chegada_em) : 'Aguardando retorno'}</small>
                        </div>
                      </td>
                      <td data-rotulo="Hodômetro" className="codigo">
                        {formatarNumero(v.km_saida)} → {v.km_chegada !== null ? formatarNumero(v.km_chegada) : '...'}
                      </td>
                      <td data-rotulo="Rodado / Tempo">
                        {v.status === 'aberta' ? (
                          <span className="selo selo-atencao">Em viagem</span>
                        ) : v.status === 'cancelada' ? (
                          <span className="selo selo-ruim">Cancelada</span>
                        ) : (
                          <div className="duas-linhas">
                            <strong>{formatarNumero(v.km_rodados)} km</strong>
                            <small>{formatarDuracao(v.minutos_gastos)}</small>
                          </div>
                        )}
                      </td>
                      <td data-rotulo="Registrado por">
                        <div className="duas-linhas">
                          <RegistradoPor nome={v.registrado_por_nome} funcao={v.registrado_por_funcao} />
                          {v.chegada_registrado_por_nome && (
                            <small>
                              Chegada: {v.chegada_registrado_por_nome}
                              {ROTULO_FUNCAO[v.chegada_registrado_por_funcao] ? ` (${ROTULO_FUNCAO[v.chegada_registrado_por_funcao]})` : ''}
                            </small>
                          )}
                        </div>
                      </td>
                      {podeOperar && (
                        <td data-rotulo="Ações">
                          <div className="acoes">
                            {v.status === 'aberta' && (
                              <button type="button" className="botao botao-sucesso botao-pequeno" onClick={() => abrirModalChegada(v)}>
                                Registrar Chegada
                              </button>
                            )}
                            {v.status !== 'cancelada' && usuario.gestor && (
                              <button type="button" className="botao botao-perigo botao-pequeno" onClick={() => cancelarViagem(v)}>
                                Cancelar
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* Modal de Nova Saída */}
      <Modal
        aberto={modalSaida}
        titulo="Nova Saída de Veículo da Frota"
        subtitulo="O KM de saída é preenchido automaticamente pelo último retorno registrado."
        aoFechar={() => setModalSaida(false)}
      >
        <MensagemStatus tipo="erro">{erroModal}</MensagemStatus>
        {canhotosFaltantesMotorista > 0 && (
          <MensagemStatus tipo="alerta">
            Atenção Guarita: o motorista <strong>{formSaida.motorista_nome}</strong> possui{' '}
            <strong>{canhotosFaltantesMotorista} canhoto(s) de NF pendente(s)</strong> de viagem anterior! Cobre a entrega antes da saída.
          </MensagemStatus>
        )}

        <form className="formulario" onSubmit={submeterSaida}>
          <div className="campos">
            <label className="campo campo-curto">
              Placa da Frota *
              <select value={formSaida.placa} onChange={(e) => selecionarPlacaSaida(e.target.value)} required>
                <option value="">Selecione...</option>
                {veiculosDisponiveis.map((v) => (
                  <option key={v.placa} value={v.placa}>
                    {v.placa} — {formatarNumero(v.ultimo_km)} km
                  </option>
                ))}
              </select>
            </label>

            <label className="campo campo-curto">
              Finalidade *
              <select
                value={formSaida.tipo_viagem}
                onChange={(e) => setFormSaida({ ...formSaida, tipo_viagem: e.target.value })}
              >
                <option value="entrega">Entrega / Coleta (exige DOC)</option>
                <option value="manutencao">Manutenção / Lava Jato / Oficina</option>
                <option value="administrativo">Uso Administrativo / Interno</option>
              </select>
            </label>

            <label className="campo">
              DOC / SIGE {formSaida.tipo_viagem === 'entrega' && formSaida.numeros_nf.length === 0 ? '(ou informe as NFs)' : '(opcional)'}
              <input
                type="text"
                placeholder="Ex.: 147417 ou SIGE:485"
                value={formSaida.documento}
                onChange={(e) => {
                  const v = e.target.value
                  // chave NF-e bipada no campo errado: vira NF
                  if (v.replace(/\D/g, '').length === 44) {
                    setFormSaida({ ...formSaida, numeros_nf: [...new Set([...formSaida.numeros_nf, ...separarNfs(v)])] })
                  } else {
                    setFormSaida({ ...formSaida, documento: v })
                  }
                }}
              />
            </label>
          </div>

          <CampoNfs
            id="nfs-saida-frota"
            rotulo={`NFs da viagem${formSaida.tipo_viagem === 'entrega' ? ' (pelo menos 1 NF ou o DOC)' : ' (opcional)'}`}
            dica="Várias NFs: separe por / ou vírgula, ou bipe a chave de 44 dígitos de cada nota. Na chegada a guarita confere os canhotos dessas NFs."
            valor={formSaida.numeros_nf}
            aoMudar={(lista) => setFormSaida((ant) => ({ ...ant, numeros_nf: lista }))}
          />

          <div className="campos">
            <label className="campo">
              Motorista *
              <input
                type="text"
                list="lista-motoristas-frota"
                placeholder="Selecione ou digite o nome"
                value={formSaida.motorista_nome}
                onChange={(e) => setFormSaida({ ...formSaida, motorista_nome: e.target.value })}
                required
              />
              <datalist id="lista-motoristas-frota">
                {dados.motoristas
                  .filter((m) => m.ativo !== false)
                  .map((m) => (
                    <option key={m.id} value={m.nome} />
                  ))}
              </datalist>
            </label>

            <label className="campo campo-curto">
              KM de Saída *
              <input
                type="number"
                min="0"
                step="1"
                value={formSaida.km_saida}
                onChange={(e) => setFormSaida({ ...formSaida, km_saida: e.target.value })}
                required
              />
              {veiculoSelecionado && (
                <small>
                  {Number(veiculoSelecionado.ultimo_km) > 0
                    ? `Último KM da placa: ${formatarNumero(veiculoSelecionado.ultimo_km)}`
                    : 'Placa ainda sem KM registrado: digite o do hodômetro.'}
                </small>
              )}
            </label>

            <label className="campo">
              Data / Hora de Saída *
              <input
                type="datetime-local"
                value={formSaida.saida_local}
                onChange={(e) => setFormSaida({ ...formSaida, saida_local: e.target.value })}
                required
              />
            </label>
          </div>

          {kmMenorQueAnterior && (
            <label className="campo">
              Justificativa de divergência de KM (obrigatória pois o KM digitado é menor que o anterior) *
              <input
                type="text"
                placeholder="Explique o motivo (ex.: correção de erro de digitação no retorno anterior)"
                value={formSaida.divergencia_km_motivo}
                onChange={(e) => setFormSaida({ ...formSaida, divergencia_km_motivo: e.target.value })}
                required
              />
            </label>
          )}

          <div className="campos">
            <label className="campo">
              Cliente / Local *
              <input
                type="text"
                placeholder="Ex.: BRF S.A, SÃO SALVADOR, LAVA JATO, OFICINA..."
                value={formSaida.cliente}
                onChange={(e) => setFormSaida({ ...formSaida, cliente: e.target.value })}
                required
              />
            </label>
            <label className="campo">
              Cidade / Destino *
              <input
                type="text"
                placeholder="Ex.: RIO VERDE - GO / UBERLÂNDIA - MG"
                value={formSaida.destino}
                onChange={(e) => setFormSaida({ ...formSaida, destino: e.target.value })}
                required
              />
            </label>
          </div>

          {formSaida.tipo_viagem === 'entrega' && (
            <div className="campos">
              <label className="marcar">
                <input
                  type="checkbox"
                  checked={formSaida.gerar_canhoto}
                  onChange={(e) => setFormSaida({ ...formSaida, gerar_canhoto: e.target.checked })}
                />
                Gerar controle automático de Canhoto(s) NF pendente(s) para esta viagem
              </label>
              {formSaida.gerar_canhoto && formSaida.numeros_nf.length > 0 && (
                <span className="explicacao" style={{ margin: 0, alignSelf: 'center' }}>
                  {formSaida.numeros_nf.length} canhoto(s): um por NF informada.
                </span>
              )}
              {formSaida.gerar_canhoto && formSaida.numeros_nf.length === 0 && (
                <label className="campo campo-curto">
                  Qtd. de Canhotos NF
                  <input
                    type="number"
                    min="1"
                    max="200"
                    value={formSaida.qtd_canhotos}
                    onChange={(e) => setFormSaida({ ...formSaida, qtd_canhotos: e.target.value })}
                  />
                </label>
              )}
            </div>
          )}

          <div className="acoes-rodape">
            <button type="button" className="botao botao-discreto" onClick={() => setModalSaida(false)}>
              Cancelar
            </button>
            <button type="submit" className="botao botao-primario" disabled={salvando}>
              {salvando ? 'Gravando...' : 'Confirmar Saída'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal de Registrar Chegada */}
      <Modal
        aberto={Boolean(viagemChegada)}
        titulo={viagemChegada ? `Registrar Chegada — Placa ${viagemChegada.placa}` : 'Registrar Chegada'}
        subtitulo={viagemChegada ? `Motorista: ${viagemChegada.motorista_nome} · KM Saída: ${formatarNumero(viagemChegada.km_saida)}` : ''}
        aoFechar={fecharChegada}
      >
        <MensagemStatus tipo="erro">{erroModal}</MensagemStatus>
        {viagemChegada && conferencia && (
          <div className="formulario">
            <MensagemStatus tipo={conferencia.ok ? 'sucesso' : 'alerta'}>
              {conferencia.ok ? (
                <>Conferência OK: todos os canhotos esperados voltaram.</>
              ) : conferencia.por_quantidade ? (
                <>
                  Conferência parcial: entregues <strong>{conferencia.qtd_entregue}</strong> de{' '}
                  <strong>{conferencia.qtd_total}</strong> canhoto(s). Falta(m){' '}
                  <strong>{conferencia.qtd_faltando}</strong> canhoto(s).
                </>
              ) : (
                <>
                  Conferência com diferença. {(conferencia.faltando || []).length > 0 && <>Faltam <strong>{conferencia.faltando.length}</strong> canhoto(s). </>}
                  {(conferencia.extras || []).length > 0 && <>Voltaram <strong>{conferencia.extras.length}</strong> que não estavam na saída.</>}
                </>
              )}
            </MensagemStatus>
            {conferencia.por_quantidade ? (
              <div className="resumos resumos-estaticos">
                <div className="resumo-chip">
                  <strong>{conferencia.qtd_total}</strong>
                  <span>Esperados</span>
                </div>
                <div className="resumo-chip">
                  <strong>{conferencia.qtd_entregue}</strong>
                  <span>Entregues</span>
                </div>
                <div className="resumo-chip">
                  <strong>{conferencia.qtd_faltando}</strong>
                  <span>Faltando</span>
                </div>
              </div>
            ) : (
              <div className="conferencia-grade">
                {[
                  ['Esperadas', conferencia.esperadas, ''],
                  ['Recebidas', conferencia.recebidas, 'selo-ok'],
                  ['Faltando', conferencia.faltando, 'selo-ruim'],
                  ['Extras', conferencia.extras, 'selo-atencao'],
                ].map(([rotulo, lista, cls]) => (
                  <div key={rotulo}>
                    <strong>
                      {rotulo} ({(lista || []).length})
                    </strong>
                    <div className="etiquetas">
                      {(lista || []).length === 0 ? (
                        <span className="vazio">nenhuma</span>
                      ) : (
                        lista.map((nf) => (
                          <span key={nf} className={`selo ${cls}`}>
                            NF {nf}
                          </span>
                        ))
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {((conferencia.faltando || []).length > 0 || Number(conferencia.qtd_faltando || 0) > 0) && (
              <p className="explicacao" style={{ margin: 0 }}>
                Os canhotos faltando continuam em <strong>Pátio &amp; Canhotos NF</strong> como pendentes, para dar baixa quando chegarem.
              </p>
            )}
            <div className="acoes-rodape">
              <button type="button" className="botao botao-primario" onClick={fecharChegada}>
                Concluir
              </button>
            </div>
          </div>
        )}
        {viagemChegada && !conferencia && (
          <form className="formulario" onSubmit={submeterChegada}>
            <div className="campos">
              <label className="campo campo-curto">
                KM de Saída (registrado)
                <input type="text" value={formatarNumero(viagemChegada.km_saida)} readOnly tabIndex={-1} />
              </label>

              <label className="campo">
                KM de Chegada (mínimo {formatarNumero(viagemChegada.km_saida)}) *
                <input
                  type="number"
                  min={viagemChegada.km_saida}
                  step="1"
                  placeholder={`Digite KM >= ${viagemChegada.km_saida}`}
                  value={formChegada.km_chegada}
                  onChange={(e) => setFormChegada({ ...formChegada, km_chegada: e.target.value })}
                  required
                  autoFocus
                />
                {previaKmRodados !== null && (
                  <small>
                    Distância calculada nesta viagem: <strong>{formatarNumero(previaKmRodados)} km rodados</strong>
                  </small>
                )}
              </label>

              <label className="campo">
                Data / Hora de Chegada *
                <input
                  type="datetime-local"
                  value={formChegada.chegada_local}
                  onChange={(e) => setFormChegada({ ...formChegada, chegada_local: e.target.value })}
                  required
                />
              </label>
            </div>

            <label className="campo">
              Observações de Retorno (opcional)
              <input
                type="text"
                placeholder="Ex.: Veículo retornou sem avarias / entregue canhoto na guarita"
                value={formChegada.observacao}
                onChange={(e) => setFormChegada({ ...formChegada, observacao: e.target.value })}
              />
            </label>

            <fieldset className="conferencia-canhotos">
              <legend>Conferência dos canhotos</legend>
              {canhotoViagem && canhotoViagem.carregando ? (
                <p className="vazio">Buscando as NFs que saíram nesta viagem...</p>
              ) : canhotoViagem && canhotoViagem.esperadas.length > 0 ? (
                <>
                  <p className="explicacao" style={{ margin: 0 }}>
                    Marque os canhotos que o motorista entregou ({marcadas.length} de {canhotoViagem.esperadas.length}).
                    {canhotoViagem.jaEntregues.length > 0 && ` Já entregues antes: ${canhotoViagem.jaEntregues.join(', ')}.`}
                  </p>
                  <div className="acoes">
                    <button
                      type="button"
                      className="botao botao-discreto botao-pequeno"
                      onClick={() => setMarcadas(marcadas.length === canhotoViagem.esperadas.length ? [] : [...canhotoViagem.esperadas])}
                    >
                      {marcadas.length === canhotoViagem.esperadas.length ? 'Desmarcar todas' : 'Marcar todas'}
                    </button>
                  </div>
                  <div className="caixas-nf">
                    {canhotoViagem.esperadas.map((nf) => (
                      <label key={nf} className={`caixa-nf${marcadas.includes(nf) ? ' caixa-nf-marcada' : ''}`}>
                        <input type="checkbox" checked={marcadas.includes(nf)} onChange={() => alternarMarcada(nf)} />
                        NF {nf}
                      </label>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <p className="explicacao" style={{ margin: 0 }}>
                    {canhotoViagem && canhotoViagem.qtd
                      ? `Esta viagem saiu com ${canhotoViagem.qtd} canhoto(s) pendente(s) sem número individual de NF. Informe quantos voltaram ou digite/bipe as NFs abaixo.`
                      : 'Esta viagem não tem NFs pendentes de canhoto. Se o motorista trouxe canhotos, digite ou bipe abaixo.'}
                  </p>
                  {canhotoViagem && canhotoViagem.qtd > 0 && extras.length === 0 && (
                    <label className="campo campo-curto">
                      Qtd. de canhotos entregues agora
                      <input
                        type="number"
                        min="0"
                        max={canhotoViagem.qtd}
                        value={formChegada.qtd_canhotos_recebidos}
                        onChange={(e) => setFormChegada({ ...formChegada, qtd_canhotos_recebidos: e.target.value })}
                      />
                    </label>
                  )}
                </>
              )}
              <CampoNfs
                id="nfs-chegada-frota"
                rotulo="Bipar / digitar canhotos recebidos"
                dica="Bipar a chave de uma NF esperada marca a caixa dela; as que não estavam na saída entram como extras."
                valor={extras}
                aoMudar={receberBipadas}
              />
              <label className="campo">
                Observação dos canhotos (opcional)
                <input
                  type="text"
                  placeholder="Ex.: cliente ficou de enviar o canhoto da NF 1234 por e-mail"
                  value={formChegada.canhotos_observacao}
                  onChange={(e) => setFormChegada({ ...formChegada, canhotos_observacao: e.target.value })}
                />
              </label>
            </fieldset>

            <div className="acoes-rodape">
              <button type="button" className="botao botao-discreto" onClick={fecharChegada}>
                Voltar
              </button>
              <button type="submit" className="botao botao-sucesso" disabled={salvando}>
                {salvando ? 'Gravando...' : 'Confirmar Retorno ao Pátio'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </section>
  )
}
