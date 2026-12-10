import { useEffect, useState } from 'react'
import { chamarApi, enviarFormulario, urlApi } from '../../shared/lib/api.js'
import { formatarMoeda, formatarNumero } from '../../shared/lib/formatadores.js'
import MensagemStatus from '../../shared/components/MensagemStatus.jsx'
import { abrirImpressao } from '../turnos/RelatorioTurno.jsx'
import { htmlResumoMes } from './resumoMes.js'
import EnvioTurno from './EnvioTurno.jsx'

/** Mês atual na hora local (Brasília no computador da guarita), não em UTC. */
function mesLocal() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export default function Relatorios({ usuario, versao, onMudou }) {
  const [mes, setMes] = useState(mesLocal)
  const [dados, setDados] = useState(null)
  const [erro, setErro] = useState('')
  const [sucesso, setSucesso] = useState('')

  // Importação das planilhas antigas (CONTROLE VEÍCULOS e CONTROLE DIÁRIO)
  const [arquivo, setArquivo] = useState(null)
  const [previaImportacao, setPreviaImportacao] = useState(null)
  const [importando, setImportando] = useState(false)

  useEffect(() => {
    const qs = mes ? `?mes=${encodeURIComponent(mes)}` : ''
    chamarApi(`/relatorios${qs}`).then((r) => {
      if (r.sucesso) {
        setDados(r)
        setErro('')
      } else {
        setErro(r.erro)
      }
    })
  }, [mes, versao])

  async function analisarOuGravarPlanilha(gravar) {
    if (!arquivo) return
    setImportando(true)
    setErro('')
    setSucesso('')
    const fd = new FormData()
    fd.append('planilha', arquivo)
    if (gravar) fd.append('gravar', 'sim')
    const r = await enviarFormulario('/importar/planilha', fd)
    setImportando(false)
    if (!r.sucesso) {
      setErro(r.erro)
      return
    }
    const imp = r.importacao || {}
    const gravado = Boolean(imp.gravado ?? gravar)
    setPreviaImportacao({ ...imp, gravado, abas: Array.isArray(imp.abas) ? imp.abas : [] })
    if (gravado) {
      const novas = (imp.abas || []).reduce((s, a) => s + (Number(a.novas) || 0), 0)
      const repetidas = (imp.abas || []).reduce((s, a) => s + (Number(a.repetidas) || 0), 0)
      setSucesso(`Importação gravada: ${formatarNumero(novas)} linha(s) nova(s); ${formatarNumero(repetidas)} já existiam e não foram duplicadas.`)
      onMudou()
    }
  }

  const temPassageiros = Boolean(dados && (dados.rateioTaxi || []).some((r) => r.passageiros !== undefined && r.passageiros !== null))
  const totaisImportacao = previaImportacao
    ? previaImportacao.abas.reduce(
        (s, a) => ({
          lidas: s.lidas + (Number(a.lidas) || 0),
          novas: s.novas + (Number(a.novas) || 0),
          repetidas: s.repetidas + (Number(a.repetidas) || 0),
          ignoradas: s.ignoradas + (Number(a.ignoradas) || 0),
        }),
        { lidas: 0, novas: 0, repetidas: 0, ignoradas: 0 }
      )
    : null

  return (
    <div className="conteudo">
      <EnvioTurno versao={versao} />

      <section className="cartao">
        <div className="cabecalho-cartao">
          <div>
            <h2>Fechamento Mensal, Rateios por Centro de Custo e Exportação Excel</h2>
            <p className="explicacao">
              Rateio de Táxi por CC (cada corrida dividida entre os passageiros), KM acumulado por placa, exceções de RH por setor e planilha .xlsx
              do mês com as abas Frota, KM por placa, Canhotos, Pátio, Colaboradores, Táxi, Rateio, Almoxarifado, Ocorrências e Turnos.
            </p>
          </div>
          <div className="acoes">
            <label className="campo campo-curto" style={{ minWidth: '155px' }}>
              Mês de Referência
              <input type="month" value={mes} onChange={(e) => setMes(e.target.value)} />
            </label>
            <button type="button" className="botao botao-discreto" disabled={mes === mesLocal()} onClick={() => setMes(mesLocal())}>
              Mês atual
            </button>
            <button type="button" className="botao botao-discreto" onClick={() => setMes('')}>
              Ver Tudo
            </button>
            <a className="botao botao-primario" href={urlApi(`/exportar${mes ? `?mes=${encodeURIComponent(mes)}` : ''}`)}>
              Baixar Excel Completo (.xlsx)
            </a>
            <button type="button" className="botao botao-primario" disabled={!dados} onClick={() => abrirImpressao(htmlResumoMes(dados, mes))}>
              Resumo do Mês em PDF
            </button>
          </div>
        </div>

        <MensagemStatus tipo="erro">{erro}</MensagemStatus>
        <MensagemStatus tipo="sucesso">{sucesso}</MensagemStatus>

        {dados && (
          <div className="grade-dupla">
            {/* Rateio de Táxi por Centro de Custo */}
            <div>
              <h3 style={{ marginBottom: '.5rem' }}>
                Rateio de Táxi por Centro de Custo ({formatarMoeda(dados.totalTaxiGeral)})
              </h3>
              <div className="tabela-rolagem">
                <table className="tabela-itens">
                  <thead>
                    <tr>
                      <th>Centro de Custo</th>
                      <th>Setor</th>
                      <th>Corridas</th>
                      {temPassageiros && <th>Passageiros</th>}
                      <th>Valor Total</th>
                      <th>%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dados.rateioTaxi.length === 0 && (
                      <tr>
                        <td colSpan={temPassageiros ? 6 : 5} className="vazio">Nenhuma corrida de táxi no período selecionado.</td>
                      </tr>
                    )}
                    {dados.rateioTaxi.map((r) => (
                      <tr key={r.centro_custo}>
                        <td data-rotulo="CC" className="codigo celula-destaque">{r.centro_custo}</td>
                        <td data-rotulo="Setor">{r.setor}</td>
                        <td data-rotulo="Corridas">
                          {r.corridas}
                          {r.corridas_sem_valor > 0 && (
                            <span className="selo selo-atencao" style={{ marginLeft: '.4rem' }} title="Corridas com valor ainda não informado">
                              {r.corridas_sem_valor} s/ valor
                            </span>
                          )}
                        </td>
                        {temPassageiros && <td data-rotulo="Passageiros">{formatarNumero(r.passageiros || 0)}</td>}
                        <td data-rotulo="Total">{formatarMoeda(r.valor_total)}</td>
                        <td data-rotulo="Rateio">{r.percentual}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* KM Rodados por Placa (gestão e leitura total veem tudo) */}
            {Array.isArray(dados.kmPorPlaca) && (
              <div>
                <h3 style={{ marginBottom: '.5rem' }}>KM Rodados e Viagens por Placa da Frota</h3>
                <div className="tabela-rolagem">
                  <table className="tabela-itens">
                    <thead>
                      <tr>
                        <th>Placa</th>
                        <th>Viagens</th>
                        <th>KM Rodados</th>
                        <th>Tempo Acumulado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dados.kmPorPlaca.length === 0 && (
                        <tr>
                          <td colSpan="4" className="vazio">Nenhuma viagem da frota no período selecionado.</td>
                        </tr>
                      )}
                      {dados.kmPorPlaca.map((k) => (
                        <tr key={k.placa}>
                          <td data-rotulo="Placa" className="celula-destaque">
                            <span className="placa-badge">{k.placa}</span>
                          </td>
                          <td data-rotulo="Viagens">
                            {k.viagens} {k.abertas > 0 ? `(${k.abertas} na rua)` : ''}
                          </td>
                          <td data-rotulo="KM Rodados">
                            <strong>{formatarNumero(k.km_rodados)} km</strong>
                          </td>
                          <td data-rotulo="Tempo">{k.tempo_formatado || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {dados && dados.excecoesPorSetor.length > 0 && (
          <div style={{ marginTop: '1.1rem' }}>
            <h3 style={{ marginBottom: '.5rem' }}>Exceções de Colaboradores por Setor (Fora de Horário, Vestiário e Uniforme)</h3>
            <div className="tabela-rolagem">
              <table className="tabela-itens">
                <thead>
                  <tr>
                    <th>Centro de Custo / Setor</th>
                    <th>Fora de Horário</th>
                    <th>Vestiário</th>
                    <th>Saída de Uniforme</th>
                    <th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {dados.excecoesPorSetor.map((s) => (
                    <tr key={s.chave}>
                      <td data-rotulo="Setor" className="celula-destaque">
                        <strong>{s.setor}</strong> {s.centro_custo ? <span className="codigo">({s.centro_custo})</span> : ''}
                      </td>
                      <td data-rotulo="Fora de Horário">{s.fora_horario}</td>
                      <td data-rotulo="Vestiário">{s.vestiario}</td>
                      <td data-rotulo="Uniforme">{s.uniforme}</td>
                      <td data-rotulo="Total">
                        <strong>{s.total}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {usuario.gestor && (
        <section className="cartao">
          <div className="cabecalho-cartao">
            <div>
              <h2>Importar planilhas antigas (CONTROLE VEÍCULOS e CONTROLE DIÁRIO)</h2>
              <p className="explicacao">
                Aceita as duas planilhas da guarita: as abas de placas do <strong>CONTROLE VEÍCULOS</strong> e as abas do <strong>CONTROLE DIÁRIO</strong>{' '}
                (pátio, canhotos, colaboradores, táxi, almoxarifado, ocorrências, ramais...). Primeiro <strong>Conferir</strong> mostra o que seria
                importado sem gravar nada; depois <strong>Gravar</strong>. Cada linha tem uma chave própria, então{' '}
                <strong>dá para importar a mesma planilha de novo sem duplicar</strong>: o que já existe aparece como “repetidas”.
              </p>
            </div>
          </div>

          <div className="campos" style={{ alignItems: 'flex-end' }}>
            <label className="campo">
              Arquivo .xlsx (CONTROLE VEÍCULOS ou CONTROLE DIÁRIO)
              <input
                type="file"
                accept=".xlsx,.xls,.xlsm"
                onChange={(e) => {
                  setArquivo(e.target.files?.[0] || null)
                  setPreviaImportacao(null)
                }}
              />
            </label>
            <div className="acoes">
              <button
                type="button"
                className="botao botao-discreto"
                disabled={!arquivo || importando}
                onClick={() => analisarOuGravarPlanilha(false)}
              >
                1. Conferir
              </button>
              <button
                type="button"
                className="botao botao-primario"
                disabled={!arquivo || importando || !previaImportacao || previaImportacao.gravado}
                title={!previaImportacao ? 'Confira a planilha primeiro' : ''}
                onClick={() => analisarOuGravarPlanilha(true)}
              >
                {importando ? 'Processando...' : '2. Gravar'}
              </button>
            </div>
          </div>

          {previaImportacao && (
            <div style={{ marginTop: '1rem' }}>
              <MensagemStatus tipo={previaImportacao.gravado ? 'sucesso' : 'info'}>
                {previaImportacao.gravado ? 'Gravado. ' : 'Conferência — nada foi gravado ainda. '}
                {previaImportacao.abas.length} aba(s): <strong>{formatarNumero(totaisImportacao.lidas)}</strong> linha(s) lida(s),{' '}
                <strong>{formatarNumero(totaisImportacao.novas)}</strong> nova(s), <strong>{formatarNumero(totaisImportacao.repetidas)}</strong> repetida(s),{' '}
                <strong>{formatarNumero(totaisImportacao.ignoradas)}</strong> ignorada(s).
              </MensagemStatus>
              {previaImportacao.abas.length === 0 ? (
                <p className="vazio">Nenhuma aba reconhecida nesta planilha.</p>
              ) : (
                <div className="tabela-rolagem">
                  <table className="tabela-itens">
                    <thead>
                      <tr>
                        <th>Aba da planilha</th>
                        <th>Vai para</th>
                        <th className="numero">Lidas</th>
                        <th className="numero">Novas</th>
                        <th className="numero">Repetidas</th>
                        <th className="numero">Ignoradas</th>
                        <th>Avisos</th>
                      </tr>
                    </thead>
                    <tbody>
                      {previaImportacao.abas.map((a, i) => {
                        const avisos = Array.isArray(a.avisos) ? a.avisos : []
                        return (
                          <tr key={`${a.aba}-${i}`}>
                            <td data-rotulo="Aba" className="celula-destaque">
                              <strong>{a.aba}</strong>
                            </td>
                            <td data-rotulo="Vai para">{a.destino || '—'}</td>
                            <td data-rotulo="Lidas" className="numero">
                              {formatarNumero(a.lidas || 0)}
                            </td>
                            <td data-rotulo="Novas" className="numero">
                              <strong>{formatarNumero(a.novas || 0)}</strong>
                            </td>
                            <td data-rotulo="Repetidas" className="numero">
                              {formatarNumero(a.repetidas || 0)}
                            </td>
                            <td data-rotulo="Ignoradas" className="numero">
                              {formatarNumero(a.ignoradas || 0)}
                            </td>
                            <td data-rotulo="Avisos">
                              {avisos.length === 0 ? (
                                <span className="selo selo-ok">sem avisos</span>
                              ) : (
                                <details className="detalhes-avisos">
                                  <summary>{avisos.length} aviso(s)</summary>
                                  <ul>
                                    {avisos.slice(0, 200).map((av, idx) => (
                                      <li key={idx}>{typeof av === 'string' ? av : JSON.stringify(av)}</li>
                                    ))}
                                    {avisos.length > 200 && <li>... e mais {avisos.length - 200}.</li>}
                                  </ul>
                                </details>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  )
}
