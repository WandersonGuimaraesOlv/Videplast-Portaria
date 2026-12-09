import { useEffect, useState } from 'react'
import { chamarApi, enviarJson } from '../../shared/lib/api.js'
import { ROTULO_CATEGORIA_PATIO, ROTULO_TIPO_PESSOA, formatarDataHora, formatarNumero } from '../../shared/lib/formatadores.js'
import { comRegistradoPor } from '../../shared/lib/turno.js'
import MensagemStatus from '../../shared/components/MensagemStatus.jsx'

const ROTULO_FUNCAO = { porteiro: 'Porteiro', vigilante: 'Vigilante', gestor: 'Gestão' }

/** "Registrado por FULANO (Porteiro)" de um item aberto, se a API mandar. */
function quemRegistrou(item) {
  if (!item || !item.registrado_por_nome) return ''
  const f = ROTULO_FUNCAO[item.registrado_por_funcao]
  return `Registrado por ${item.registrado_por_nome}${f ? ` (${f})` : ''}`
}

export default function PainelGuarita({ usuario, versao, onMudou, onAtalho }) {
  const [painel, setPainel] = useState(null)
  const [erro, setErro] = useState('')
  const [sucesso, setSucesso] = useState('')
  const [codigoLeitor, setCodigoLeitor] = useState('')

  const podeOperar = Boolean(usuario.gestor || usuario.operador)

  useEffect(() => {
    chamarApi('/guarita/painel').then((r) => {
      if (r.sucesso) {
        setPainel(r)
        setErro('')
      } else {
        setErro(r.erro)
      }
    })
  }, [versao])

  async function processarLeitorUsb(e) {
    e.preventDefault()
    const valor = codigoLeitor.trim()
    if (!valor) return
    setCodigoLeitor('')
    const soDigitos = valor.replace(/\D/g, '')

    // 44 dígitos = Chave de Acesso NF-e -> abre Canhotos NF já com a chave
    if (soDigitos.length === 44) {
      onAtalho({ aba: 'patio', subAba: 'canhotos', abrirModal: true, documento: soDigitos })
      return
    }
    // Formato de placa ABC1234 ou ABC1D23 -> Frota com a placa (se ela está na rua, abre a chegada)
    const placa = valor.toUpperCase().replace(/[^A-Z0-9]/g, '')
    if (/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(placa)) {
      const naRua = Boolean(painel && painel.viagensAbertas.some((v) => v.placa === placa))
      let ehDaFrota = true
      if (!naRua) {
        // placa fora da frota interna = terceiro: vai para o Pátio já com a placa
        const lista = painel && Array.isArray(painel.veiculos) ? painel.veiculos : await chamarApi('/frota').then((r) => (r.sucesso ? r.veiculos || [] : null))
        if (Array.isArray(lista)) ehDaFrota = lista.some((v) => v.placa === placa)
      }
      if (ehDaFrota || naRua) {
        onAtalho({ aba: 'frota', abrirModal: true, placa })
      } else {
        onAtalho({ aba: 'patio', subAba: 'terceiros', abrirModal: true, placa })
      }
      return
    }
    // Crachá -> abre Colaboradores já com o crachá preenchido
    onAtalho({ aba: 'pessoas', tipoPessoa: 'fora_horario', abrirModal: true, cracha: valor })
  }

  // Chegada abre o lançamento da Frota (com a conferência dos canhotos das NFs que saíram)
  function chegadaFrota(viagem) {
    onAtalho({ aba: 'frota', chegadaViagemId: viagem.id, placa: viagem.placa })
  }

  async function saidaRapidaPatio(item) {
    const r = await enviarJson(`/patio/${item.id}/saida`, 'POST', comRegistradoPor({}))
    if (!r.sucesso) {
      setErro(r.erro)
      return
    }
    setSucesso(`Saída do pátio registrada para ${item.nome_pessoa}.`)
    onMudou()
  }

  async function baixaRapidaPessoa(item) {
    const r = await enviarJson(`/colaboradores/${item.id}/baixa`, 'POST', comRegistradoPor({}))
    if (!r.sucesso) {
      setErro(r.erro)
      return
    }
    setSucesso(`Baixa registrada para ${item.nome_colaborador}.`)
    onMudou()
  }

  if (!painel) {
    return (
      <section className="cartao">
        <MensagemStatus tipo="erro">{erro}</MensagemStatus>
        {!erro && <p className="vazio">Carregando Painel Operacional da Guarita...</p>}
      </section>
    )
  }

  const c = painel.contadores

  return (
    <>
      <section className="cartao">
        <div className="cabecalho-cartao">
          <div>
            <h2>Painel Operacional da Guarita — Tempo Real</h2>
            <p className="explicacao">
              Visão imediata de tudo que está em aberto no turno. Clique nos cartões ou use os botões de lançamento rápido.
            </p>
          </div>
        </div>

        <MensagemStatus tipo="erro">{erro}</MensagemStatus>
        <MensagemStatus tipo="sucesso">{sucesso}</MensagemStatus>

        <div className="resumos">
          <button type="button" className="resumo-chip" onClick={() => onAtalho({ aba: 'frota' })}>
            <strong>
              {c.frota_na_rua} <small style={{ fontSize: '.85rem', color: '#64748b' }}>/ {c.frota_total}</small>
            </strong>
            <span>Veículos da frota na rua</span>
          </button>

          <button type="button" className="resumo-chip" onClick={() => onAtalho({ aba: 'patio', subAba: 'terceiros' })}>
            <strong>{c.patio_abertos}</strong>
            <span>Terceiros / Visitantes no pátio</span>
          </button>

          <button
            type="button"
            className={`resumo-chip${c.crachas_vestiario_abertos > 0 ? ' resumo-chip-alerta' : ''}`}
            onClick={() => onAtalho({ aba: 'pessoas', tipoPessoa: 'fora_horario' })}
          >
            <strong>{c.crachas_vestiario_abertos}</strong>
            <span>Provisórios / Vestiário abertos</span>
          </button>

          <button
            type="button"
            className={`resumo-chip${c.canhotos_faltantes > 0 ? ' resumo-chip-alerta' : ''}`}
            onClick={() => onAtalho({ aba: 'patio', subAba: 'canhotos' })}
          >
            <strong>{c.canhotos_faltantes}</strong>
            <span>Canhotos de NF faltantes</span>
          </button>

          <button
            type="button"
            className={`resumo-chip${c.almoxarifado_sem_sap > 0 ? ' resumo-chip-alerta' : ''}`}
            onClick={() => onAtalho({ aba: 'almoxarifado' })}
          >
            <strong>{c.almoxarifado_sem_sap}</strong>
            <span>Almoxarifado sem baixa SAP</span>
          </button>
        </div>

        {podeOperar && (
          <>
            <div className="atalhos-guarita" style={{ marginBottom: '.9rem' }}>
              <button type="button" className="botao-atalho" onClick={() => onAtalho({ aba: 'frota', abrirModal: true })}>
                <strong>+ Nova Saída Frota</strong>
                <span>Puxa último KM da placa automaticamente</span>
              </button>
              <button
                type="button"
                className="botao-atalho"
                onClick={() => onAtalho({ aba: 'patio', subAba: 'terceiros', abrirModal: true })}
              >
                <strong>+ Terceiro / Visitante / Ônibus</strong>
                <span>Valida SAP/SIGE, LGPD e atraso de turno</span>
              </button>
              <button
                type="button"
                className="botao-atalho"
                onClick={() => onAtalho({ aba: 'pessoas', tipoPessoa: 'fora_horario', abrirModal: true })}
              >
                <strong>+ Colaborador / Táxi</strong>
                <span>Fora de hora, uniforme, vestiário ou táxi CC</span>
              </button>
              <button type="button" className="botao-atalho" onClick={() => onAtalho({ aba: 'almoxarifado', abrirModal: true })}>
                <strong>+ Retirada Almoxarifado</strong>
                <span>Saída fora de hora com fila para o SAP</span>
              </button>
              <button type="button" className="botao-atalho" onClick={() => onAtalho({ aba: 'ocorrencias', abrirModal: true })}>
                <strong>+ Livro de Ocorrências</strong>
                <span>Registro imutável por turno com foto</span>
              </button>
            </div>

            <form className="barra-leitor" onSubmit={processarLeitorUsb}>
              <strong>Leitor USB Rápido:</strong>
              <input
                type="text"
                placeholder="Bipe aqui o Crachá do colaborador, Placa ou Chave NF-e (44 dígitos) e tecle Enter..."
                value={codigoLeitor}
                onChange={(e) => setCodigoLeitor(e.target.value)}
              />
              <button type="submit" className="botao botao-primario">
                Abrir Lançamento
              </button>
            </form>
          </>
        )}
      </section>

      <div className="grade-dupla">
        {/* Coluna 1: Frota na Rua aguardando chegada */}
        <section className="cartao">
          <div className="cabecalho-cartao">
            <h3>Frota Interna na Rua ({painel.viagensAbertas.length})</h3>
            <button type="button" className="botao botao-discreto botao-pequeno" onClick={() => onAtalho({ aba: 'frota' })}>
              Ver Frota
            </button>
          </div>
          {painel.viagensAbertas.length === 0 ? (
            <p className="vazio">Todos os veículos da frota estão no pátio.</p>
          ) : (
            <div className="tabela-rolagem">
              <table className="tabela-itens">
                <thead>
                  <tr>
                    <th>Placa</th>
                    <th>Motorista / Destino</th>
                    <th>Saída</th>
                    <th>Baixa</th>
                  </tr>
                </thead>
                <tbody>
                  {painel.viagensAbertas.slice(0, 8).map((v) => (
                    <tr key={v.id}>
                      <td data-rotulo="Placa" className="celula-destaque">
                        <div className="acoes">
                          <span className="placa-badge">{v.placa}</span>
                          {v.alerta_atraso && <span className="selo selo-ruim">{v.horas_fora}h fora</span>}
                        </div>
                      </td>
                      <td data-rotulo="Motorista">
                        <div className="duas-linhas">
                          <strong>{v.motorista_nome}</strong>
                          <small>{v.cliente} — {v.destino}</small>
                          {quemRegistrou(v) && <small className="quem-registrou">{quemRegistrou(v)}</small>}
                        </div>
                      </td>
                      <td data-rotulo="Saída">
                        <div className="duas-linhas">
                          <span>{formatarDataHora(v.saida_em)}</span>
                          <small className="codigo">KM {formatarNumero(v.km_saida)}</small>
                        </div>
                      </td>
                      <td data-rotulo="Ação">
                        {podeOperar && (
                          <button type="button" className="botao botao-sucesso botao-pequeno" onClick={() => chegadaFrota(v)}>
                            Chegada
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Coluna 2: Terceiros / Visitantes no pátio e Crachás Provisórios */}
        <section className="cartao">
          <div className="cabecalho-cartao">
            <h3>No Pátio & Crachás em Aberto ({painel.patioAberto.length + painel.pessoasAbertas.length})</h3>
            <button type="button" className="botao botao-discreto botao-pequeno" onClick={() => onAtalho({ aba: 'patio' })}>
              Ver Pátio
            </button>
          </div>
          {painel.patioAberto.length === 0 && painel.pessoasAbertas.length === 0 ? (
            <p className="vazio">Nenhum terceiro no pátio nem crachá provisório pendente de devolução.</p>
          ) : (
            <div className="tabela-rolagem">
              <table className="tabela-itens">
                <thead>
                  <tr>
                    <th>Origem</th>
                    <th>Nome / Empresa / Setor</th>
                    <th>Entrada</th>
                    <th>Baixa</th>
                  </tr>
                </thead>
                <tbody>
                  {painel.patioAberto.slice(0, 5).map((p) => (
                    <tr key={`patio-${p.id}`}>
                      <td data-rotulo="Tipo" className="celula-destaque">
                        <div className="acoes">
                          {p.placa && <span className="placa-badge">{p.placa}</span>}
                          <span className="selo">{ROTULO_CATEGORIA_PATIO[p.categoria]}</span>
                        </div>
                      </td>
                      <td data-rotulo="Pessoa">
                        <div className="duas-linhas">
                          <strong>{p.nome_pessoa}</strong>
                          <small>{p.empresa} · {p.destino_setor}</small>
                          {quemRegistrou(p) && <small className="quem-registrou">{quemRegistrou(p)}</small>}
                        </div>
                      </td>
                      <td data-rotulo="Entrada">{formatarDataHora(p.entrada_em)}</td>
                      <td data-rotulo="Baixa">
                        {podeOperar && (
                          <button type="button" className="botao botao-sucesso botao-pequeno" onClick={() => saidaRapidaPatio(p)}>
                            Saída
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {painel.pessoasAbertas.slice(0, 5).map((r) => (
                    <tr key={`pes-${r.id}`}>
                      <td data-rotulo="Rotina" className="celula-destaque">
                        <span className="selo selo-atencao">{ROTULO_TIPO_PESSOA[r.tipo]}</span>
                      </td>
                      <td data-rotulo="Colaborador">
                        <div className="duas-linhas">
                          <strong>{r.nome_colaborador}</strong>
                          <small>
                            Crachá {r.cracha} {r.cracha_provisorio ? `· Prov. ${r.cracha_provisorio}` : ''}
                          </small>
                          {quemRegistrou(r) && <small className="quem-registrou">{quemRegistrou(r)}</small>}
                        </div>
                      </td>
                      <td data-rotulo="Entrada">{formatarDataHora(r.entrada_em)}</td>
                      <td data-rotulo="Baixa">
                        {podeOperar && (
                          <button type="button" className="botao botao-sucesso botao-pequeno" onClick={() => baixaRapidaPessoa(r)}>
                            Baixar
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  )
}
