import { useEffect, useMemo, useState } from 'react'
import { chamarApi } from '../../shared/lib/api.js'
import { formatarDataHora, formatarNumero } from '../../shared/lib/formatadores.js'
import MensagemStatus from '../../shared/components/MensagemStatus.jsx'
import RelatorioTurno, { TURNOS, imprimirRelatorio } from './RelatorioTurno.jsx'

// Cores dos turnos no gráfico (paleta categórica validada para daltonismo; o turno também aparece na legenda e na tabela)
const COR_TURNO = { '1º Turno': '#2a78d6', '2º Turno': '#eb6834', '3º Turno': '#1baf7a' }

const CATEGORIAS = [
  ['viagens', 'Frota'],
  ['patio', 'Pátio'],
  ['pessoas', 'Colaboradores'],
  ['canhotos', 'Canhotos'],
  ['almoxarifado', 'Almoxarifado'],
  ['ocorrencias', 'Ocorrências'],
]

/** Data local (não UTC) no formato YYYY-MM-DD. */
function dataLocal(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function diasAtras(n) {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return dataLocal(d)
}
function rotuloDia(dia) {
  const [a, m, d] = String(dia).split('-').map(Number)
  if (!a) return dia
  const dt = new Date(a, m - 1, d)
  return `${dt.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`
}
const umDecimal = (n) => (Math.round(Number(n || 0) * 10) / 10).toLocaleString('pt-BR')

/** Barras agrupadas por dia (um grupo por dia, uma barra por turno), em SVG puro. */
function GraficoPorDia({ porDia }) {
  const [dica, setDica] = useState(null)
  if (!porDia || porDia.length === 0) return <p className="vazio">Sem movimento no período.</p>
  const maximo = Math.max(1, ...porDia.flatMap((d) => TURNOS.map((t) => Number(d[t]) || 0)))
  const alturaUtil = 160
  const larguraBarra = 12
  const vao = 2
  const larguraGrupo = TURNOS.length * (larguraBarra + vao) + 14
  const margemEsq = 30
  const largura = margemEsq + porDia.length * larguraGrupo + 6
  const altura = alturaUtil + 40
  const passos = [0, Math.ceil(maximo / 2), maximo]

  return (
    <div className="grafico-dias">
      <div className="legenda-grafico" aria-hidden="true">
        {TURNOS.map((t) => (
          <span key={t}>
            <i style={{ background: COR_TURNO[t] }} /> {t}
          </span>
        ))}
      </div>
      <div className="grafico-rolagem">
        <svg
          viewBox={`0 0 ${largura} ${altura}`}
          width={largura}
          height={altura}
          role="img"
          aria-label="Registros por dia e por turno"
          onMouseLeave={() => setDica(null)}
        >
          {passos.map((p) => {
            const y = 10 + alturaUtil - (p / maximo) * alturaUtil
            return (
              <g key={p}>
                <line x1={margemEsq} x2={largura} y1={y} y2={y} stroke="#e2e8f0" strokeWidth="1" />
                <text x={margemEsq - 6} y={y + 4} textAnchor="end" fontSize="10" fill="#64748b">
                  {p}
                </text>
              </g>
            )
          })}
          {porDia.map((d, i) => {
            const x0 = margemEsq + i * larguraGrupo + 7
            return (
              <g key={d.dia}>
                {TURNOS.map((t, j) => {
                  const v = Number(d[t]) || 0
                  const h = (v / maximo) * alturaUtil
                  const x = x0 + j * (larguraBarra + vao)
                  const y = 10 + alturaUtil - h
                  const r = Math.min(4, h / 2)
                  // barra com topo arredondado (4px) e base reta no eixo
                  const caminho =
                    h <= 0
                      ? ''
                      : `M${x},${y + h} L${x},${y + r} Q${x},${y} ${x + r},${y} L${x + larguraBarra - r},${y} Q${x + larguraBarra},${y} ${x + larguraBarra},${y + r} L${x + larguraBarra},${y + h} Z`
                  return (
                    <g key={t}>
                      {caminho && <path d={caminho} fill={COR_TURNO[t]} />}
                      <rect
                        x={x - 1}
                        y={10}
                        width={larguraBarra + 2}
                        height={alturaUtil}
                        fill="transparent"
                        onMouseEnter={() => setDica({ x: x + larguraBarra / 2, y, texto: `${rotuloDia(d.dia)} · ${t}: ${v}` })}
                        onClick={() => setDica({ x: x + larguraBarra / 2, y, texto: `${rotuloDia(d.dia)} · ${t}: ${v}` })}
                      >
                        <title>{`${rotuloDia(d.dia)} · ${t}: ${v} registro(s)`}</title>
                      </rect>
                    </g>
                  )
                })}
                <text x={x0 + (TURNOS.length * (larguraBarra + vao)) / 2} y={altura - 12} textAnchor="middle" fontSize="10" fill="#475569">
                  {rotuloDia(d.dia)}
                </text>
              </g>
            )
          })}
          <line x1={margemEsq} x2={largura} y1={10 + alturaUtil} y2={10 + alturaUtil} stroke="#94a3b8" strokeWidth="1" />
          {dica && (
            <g pointerEvents="none">
              <rect
                x={Math.min(Math.max(dica.x - 70, 0), largura - 140)}
                y={Math.max(dica.y - 30, 0)}
                width="140"
                height="22"
                rx="4"
                fill="#0f172a"
              />
              <text
                x={Math.min(Math.max(dica.x, 70), largura - 70)}
                y={Math.max(dica.y - 30, 0) + 15}
                textAnchor="middle"
                fontSize="11"
                fill="#fff"
              >
                {dica.texto}
              </text>
            </g>
          )}
        </svg>
      </div>
      <details className="detalhes-tabela">
        <summary>Ver os números por dia (tabela)</summary>
        <div className="tabela-rolagem">
          <table className="tabela-itens">
            <thead>
              <tr>
                <th>Dia</th>
                {TURNOS.map((t) => (
                  <th key={t} className="numero">
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {porDia.map((d) => (
                <tr key={d.dia}>
                  <td data-rotulo="Dia" className="celula-destaque">
                    {rotuloDia(d.dia)}
                  </td>
                  {TURNOS.map((t) => (
                    <td key={t} data-rotulo={t} className="numero">
                      {Number(d[t]) || 0}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}

/** Aba Turnos: relatório do turno, lista por período e indicadores (semana / mês). */
export default function Turnos({ usuario, versao }) {
  const [visao, setVisao] = useState('relatorio')
  const [erro, setErro] = useState('')

  // (a) Relatório
  const [turnoEscolhido, setTurnoEscolhido] = useState(null) // id
  const [relatorio, setRelatorio] = useState(null)
  const [carregandoRel, setCarregandoRel] = useState(false)

  // (b) Lista
  const [de, setDe] = useState(() => diasAtras(6))
  const [ate, setAte] = useState(() => dataLocal())
  const [turnos, setTurnos] = useState([])
  const [carregandoLista, setCarregandoLista] = useState(true)

  // (c) Indicadores
  const [periodo, setPeriodo] = useState('semana')
  const [ref, setRef] = useState(() => dataLocal())
  const [indicadores, setIndicadores] = useState(null)

  // Turno a mostrar: o escolhido; senão o aberto do posto; senão o mais recente da lista.
  useEffect(() => {
    let ativo = true
    async function carregar() {
      setCarregandoRel(true)
      let id = turnoEscolhido
      if (!id) {
        const qs = usuario.posto ? `?posto=${encodeURIComponent(usuario.posto)}` : ''
        const ra = await chamarApi(`/turnos/atual${qs}`)
        if (ra.sucesso && ra.turno) id = ra.turno.id
      }
      if (!id) {
        const rl = await chamarApi(`/turnos?de=${diasAtras(30)}&ate=${dataLocal()}`)
        if (rl.sucesso && Array.isArray(rl.turnos) && rl.turnos[0]) id = rl.turnos[0].id
      }
      if (!ativo) return
      if (!id) {
        setRelatorio(null)
        setCarregandoRel(false)
        return
      }
      const r = await chamarApi(`/turnos/${id}/relatorio`)
      if (!ativo) return
      setCarregandoRel(false)
      if (r.sucesso) {
        setRelatorio(r.relatorio || r)
        setErro('')
      } else {
        setErro(r.erro)
      }
    }
    carregar()
    return () => {
      ativo = false
    }
  }, [turnoEscolhido, versao, usuario.posto])

  useEffect(() => {
    let ativo = true
    setCarregandoLista(true)
    const qs = new URLSearchParams()
    if (de) qs.set('de', de)
    if (ate) qs.set('ate', ate)
    chamarApi(`/turnos?${qs.toString()}`).then((r) => {
      if (!ativo) return
      setCarregandoLista(false)
      if (r.sucesso) setTurnos(r.turnos || [])
      else setErro(r.erro)
    })
    return () => {
      ativo = false
    }
  }, [de, ate, versao])

  useEffect(() => {
    if (visao !== 'indicadores') return undefined
    let ativo = true
    chamarApi(`/turnos/indicadores?periodo=${periodo}&ref=${encodeURIComponent(ref || dataLocal())}`).then((r) => {
      if (!ativo) return
      if (r.sucesso) {
        setIndicadores(r.indicadores || r)
        setErro('')
      } else {
        setErro(r.erro)
      }
    })
    return () => {
      ativo = false
    }
  }, [visao, periodo, ref, versao])

  const linhasTurno = useMemo(() => {
    const lista = (indicadores && indicadores.porTurno) || []
    return lista.map((l) => {
      const media = typeof l.media_por_turno === 'number' ? l.media_por_turno : l.turnos_abertos ? l.total / l.turnos_abertos : 0
      return { ...l, media }
    })
  }, [indicadores])
  const destaque = indicadores && indicadores.destaque
  const linhaDestaque = linhasTurno.find((l) => l.turno === destaque)

  function verRelatorio(id) {
    setTurnoEscolhido(id)
    setVisao('relatorio')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <section className="cartao">
      <div className="cabecalho-cartao nao-imprimir">
        <div>
          <h2>Turnos da Guarita — relatório e indicadores</h2>
          <p className="explicacao">
            Tudo que aconteceu em cada turno (porteiro e vigilante), o que ficou em aberto e qual turno está dando mais trabalho na semana ou no mês.
          </p>
        </div>
      </div>

      <div className="seletor-visao nao-imprimir" role="tablist">
        {[
          ['relatorio', 'Relatório do turno'],
          ['lista', 'Turnos por período'],
          ['indicadores', 'Indicadores'],
        ].map(([id, rotulo]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={visao === id}
            className={`botao botao-pequeno ${visao === id ? 'botao-primario' : 'botao-discreto'}`}
            onClick={() => setVisao(id)}
          >
            {rotulo}
          </button>
        ))}
      </div>

      <MensagemStatus tipo="erro">{erro}</MensagemStatus>

      {visao === 'relatorio' && (
        <>
          <div className="filtros nao-imprimir">
            <label className="campo">
              Turno
              <select value={turnoEscolhido || ''} onChange={(e) => setTurnoEscolhido(e.target.value ? Number(e.target.value) : null)}>
                <option value="">Turno aberto agora (ou o último)</option>
                {turnos.map((t) => (
                  <option key={t.id} value={t.id}>
                    {formatarDataHora(t.aberto_em)} · {t.turno} · {t.posto}
                    {t.status === 'aberto' ? ' (aberto)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="botao botao-discreto" disabled={!relatorio} onClick={imprimirRelatorio}>
              Imprimir relatório
            </button>
          </div>
          {carregandoRel && !relatorio ? (
            <p className="vazio">Carregando relatório do turno...</p>
          ) : relatorio ? (
            <RelatorioTurno relatorio={relatorio} />
          ) : (
            <p className="vazio">Nenhum turno encontrado nos últimos 30 dias.</p>
          )}
        </>
      )}

      {visao === 'lista' && (
        <>
          <div className="filtros">
            <label className="campo campo-curto">
              De
              <input type="date" value={de} onChange={(e) => setDe(e.target.value)} />
            </label>
            <label className="campo campo-curto">
              Até
              <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} />
            </label>
          </div>
          {carregandoLista ? (
            <p className="vazio">Carregando turnos...</p>
          ) : turnos.length === 0 ? (
            <p className="vazio">Nenhum turno no período.</p>
          ) : (
            <div className="tabela-rolagem">
              <table className="tabela-itens">
                <thead>
                  <tr>
                    <th>Turno / Posto</th>
                    <th>Aberto / Fechado</th>
                    <th>Porteiro</th>
                    <th>Vigilante</th>
                    <th className="numero">Registros</th>
                    <th>Ação</th>
                  </tr>
                </thead>
                <tbody>
                  {turnos.map((t) => (
                    <tr key={t.id}>
                      <td data-rotulo="Turno" className="celula-destaque">
                        <div className="acoes">
                          <strong>{t.turno}</strong>
                          <span className="selo">{t.posto}</span>
                          <span className={`selo ${t.status === 'aberto' ? 'selo-atencao' : 'selo-ok'}`}>{t.status === 'aberto' ? 'Aberto' : 'Fechado'}</span>
                        </div>
                      </td>
                      <td data-rotulo="Aberto / Fechado">
                        <div className="duas-linhas">
                          <span>{formatarDataHora(t.aberto_em)}</span>
                          <small>{t.fechado_em ? formatarDataHora(t.fechado_em) : 'Em andamento'}</small>
                        </div>
                      </td>
                      <td data-rotulo="Porteiro">{t.porteiro_nome || t.porteiro_cracha || '—'}</td>
                      <td data-rotulo="Vigilante">
                        {t.vigilante_nome || t.vigilante_cracha || '—'}
                        {t.substituto_nome ? ` · Subst.: ${t.substituto_nome}` : ''}
                      </td>
                      <td data-rotulo="Registros" className="numero">
                        {formatarNumero(t.total_eventos ?? t.total ?? 0)}
                      </td>
                      <td data-rotulo="Ação">
                        <button type="button" className="botao botao-discreto botao-pequeno" onClick={() => verRelatorio(t.id)}>
                          Ver relatório
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {visao === 'indicadores' && (
        <>
          <div className="filtros">
            <label className="campo campo-curto">
              Período
              <select value={periodo} onChange={(e) => setPeriodo(e.target.value)}>
                <option value="semana">Semana (segunda a domingo)</option>
                <option value="mes">Mês</option>
              </select>
            </label>
            <label className="campo campo-curto">
              Data de referência
              <input type="date" value={ref} onChange={(e) => setRef(e.target.value)} />
            </label>
          </div>

          {!indicadores ? (
            <p className="vazio">Carregando indicadores...</p>
          ) : (
            <>
              {indicadores.de && (
                <p className="explicacao">
                  Período: {formatarDataHora(indicadores.de).slice(0, 10)} até{' '}
                  {indicadores.ate ? formatarDataHora(new Date(new Date(indicadores.ate).getTime() - 1).toISOString()).slice(0, 10) : '—'}
                </p>
              )}

              {linhaDestaque ? (
                <div className="destaque-turno">
                  <span className="selo selo-ruim">Turno com mais trabalho</span>
                  <strong>{linhaDestaque.turno}</strong>
                  <span>
                    {formatarNumero(linhaDestaque.total)} registros em {linhaDestaque.turnos_abertos} turno(s) · média de {umDecimal(linhaDestaque.media)} por
                    turno
                    {linhaDestaque.ocorrencias_graves ? ` · ${linhaDestaque.ocorrencias_graves} ocorrência(s) grave(s)` : ''}
                  </span>
                </div>
              ) : (
                <p className="vazio">Sem registros no período para comparar os turnos.</p>
              )}

              <div className="tabela-rolagem" style={{ marginBottom: '1rem' }}>
                <table className="tabela-itens">
                  <thead>
                    <tr>
                      <th>Turno</th>
                      <th className="numero">Turnos abertos</th>
                      <th className="numero">Total</th>
                      <th className="numero">Média por turno</th>
                      {CATEGORIAS.map(([k, r]) => (
                        <th key={k} className="numero">
                          {r}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {linhasTurno.map((l) => (
                      <tr key={l.turno} className={l.turno === destaque ? 'linha-destaque' : ''}>
                        <td data-rotulo="Turno" className="celula-destaque">
                          <div className="acoes">
                            <i className="marca-cor" style={{ background: COR_TURNO[l.turno] || '#94a3b8' }} aria-hidden="true" />
                            <strong>{l.turno}</strong>
                            {l.turno === destaque && <span className="selo selo-ruim">Mais trabalho</span>}
                          </div>
                        </td>
                        <td data-rotulo="Turnos abertos" className="numero">
                          {l.turnos_abertos}
                        </td>
                        <td data-rotulo="Total" className="numero">
                          <strong>{formatarNumero(l.total)}</strong>
                        </td>
                        <td data-rotulo="Média por turno" className="numero">
                          {umDecimal(l.media)}
                        </td>
                        {CATEGORIAS.map(([k, r]) => (
                          <td key={k} data-rotulo={r} className="numero">
                            <div className="duas-linhas">
                              <span>
                                {formatarNumero(l[k] || 0)}
                                {k === 'ocorrencias' && l.ocorrencias_graves ? ` (${l.ocorrencias_graves} graves)` : ''}
                              </span>
                              {l.turnos_abertos > 0 && <small>{umDecimal((l[k] || 0) / l.turnos_abertos)}/turno</small>}
                            </div>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <h3 style={{ marginBottom: '.5rem', fontSize: '1rem' }}>Registros por dia e por turno</h3>
              <GraficoPorDia porDia={indicadores.porDia || []} />
            </>
          )}
        </>
      )}
    </section>
  )
}
