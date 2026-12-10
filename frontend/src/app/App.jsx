import { useEffect, useRef, useState } from 'react'
import MensagemStatus from '../shared/components/MensagemStatus.jsx'
import { chamarApi, definirUsuarioDev, ehHostLocal, obterUsuarioDev } from '../shared/lib/api.js'
import { definirRegistradoPor } from '../shared/lib/turno.js'
import PainelGuarita from '../modules/guarita/PainelGuarita.jsx'
import Frota from '../modules/frota/Frota.jsx'
import Patio from '../modules/patio/Patio.jsx'
import Pessoas from '../modules/pessoas/Pessoas.jsx'
import Almoxarifado from '../modules/almoxarifado/Almoxarifado.jsx'
import Ocorrencias from '../modules/ocorrencias/Ocorrencias.jsx'
import Relatorios from '../modules/relatorios/Relatorios.jsx'
import Equipe from '../modules/equipe/Equipe.jsx'
import Ramais from '../modules/ramais/Ramais.jsx'
import Turnos from '../modules/turnos/Turnos.jsx'
import BarraTurno from '../modules/turnos/BarraTurno.jsx'

// Quem vê cada aba (docs/ESPECIFICACAO-V2.md, "Perfis"). Papéis: gestor, operador, leitura, expedicao, almoxarifado, todos.
const ABAS = [
  { id: 'guarita', rotulo: 'Painel da Guarita', papeis: ['gestor', 'operador', 'leitura'] },
  { id: 'frota', rotulo: 'Frota Interna', papeis: ['gestor', 'operador', 'leitura', 'expedicao'] },
  { id: 'patio', rotulo: 'Pátio & Canhotos NF', papeis: ['gestor', 'operador', 'leitura'] },
  { id: 'pessoas', rotulo: 'Colaboradores & Táxi', papeis: ['gestor', 'operador', 'leitura'] },
  { id: 'almoxarifado', rotulo: 'Almoxarifado (Fora de Hora)', papeis: ['gestor', 'operador', 'leitura', 'almoxarifado'] },
  { id: 'ocorrencias', rotulo: 'Livro de Ocorrências', papeis: ['gestor', 'operador', 'leitura'] },
  { id: 'turnos', rotulo: 'Turnos', papeis: ['gestor', 'operador', 'leitura'] },
  { id: 'ramais', rotulo: 'Ramais', papeis: ['todos'] },
  { id: 'relatorios', rotulo: 'Relatórios & Planilhas', papeis: ['gestor', 'leitura'] },
  { id: 'equipe', rotulo: 'Cadastros & Equipe', papeis: ['gestor'] },
]

/** Papéis do usuário vindos de /api/eu. Supervisor de CC (ccs) conta como leitura total. */
function papeisDo(usuario) {
  if (!usuario) return new Set()
  const p = new Set(['todos'])
  if (usuario.gestor) p.add('gestor')
  if (usuario.operador) p.add('operador')
  if (usuario.leitura_total || (Array.isArray(usuario.ccs) && usuario.ccs.length > 0)) p.add('leitura')
  if (usuario.expedicao) p.add('expedicao')
  if (usuario.almoxarifado) p.add('almoxarifado')
  return p
}

const CHAVE_ABA = 'portaria-videplast:aba'
function abaGuardada() {
  try {
    return window.localStorage.getItem(CHAVE_ABA) || 'guarita'
  } catch {
    return 'guarita'
  }
}
function guardarAba(id) {
  try {
    window.localStorage.setItem(CHAVE_ABA, id)
  } catch {
    // sem problema
  }
}

function IconeGuarita() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 21h18" />
      <path d="M5 21V8l7-4 7 4v13" />
      <path d="M9 14h6" />
      <path d="M9 10h6" />
    </svg>
  )
}

export default function App() {
  const [usuario, setUsuario] = useState(null)
  const [centrosCusto, setCentrosCusto] = useState([])
  const [contadoresTopo, setContadoresTopo] = useState({})
  const [erro, setErro] = useState('')
  const [aba, setAba] = useState(abaGuardada)
  const [visitadas, setVisitadas] = useState(() => new Set([abaGuardada()]))
  const [versao, setVersao] = useState(0)
  const [atalhoPendente, setAtalhoPendente] = useState(null)
  const [perfisDev, setPerfisDev] = useState([])
  const [usuarioDevAtivo, setUsuarioDevAtivo] = useState(obterUsuarioDev)

  const mudou = () => setVersao((v) => v + 1)

  useEffect(() => {
    if (!ehHostLocal()) return
    chamarApi('/dev-perfis').then((r) => {
      if (!r.sucesso) return
      const opcoes = []
      const adicionar = (cracha, rotulo) => {
        if (cracha && !opcoes.some((o) => o.cracha === cracha)) opcoes.push({ cracha, rotulo })
      }
      ;(r.gestores || []).forEach((g) => adicionar(g.cracha, `Gestor TI — ${g.nome || g.cracha}`))
      ;(r.operadores || [])
        .filter((o) => o.ativo !== false)
        .forEach((o) =>
          adicionar(o.cracha, `${o.funcao === 'porteiro' ? 'Porteiro' : 'Vigilante'} — ${o.nome || o.cracha}`)
        )
      ;(r.perfis || []).forEach((p) => {
        const tipo = p.papel === 'gerente' ? 'Gerência' : p.papel === 'expedicao' ? 'Expedição' : 'Almoxarifado'
        adicionar(p.cracha, `${tipo} — ${p.nome || p.cracha}`)
      })
      ;(r.supervisores || []).forEach((s) =>
        adicionar(s.cracha, `Supervisor (${s.centro_custo}) — ${s.nome || s.cracha}`)
      )
      setPerfisDev(opcoes)
    })
  }, [versao])

  useEffect(() => {
    chamarApi('/eu').then((r) => {
      if (!r.sucesso) return setErro(r.erro)
      setErro('')
      setUsuario(r.usuario)
      if (ehHostLocal() && !obterUsuarioDev() && r.usuario?.cracha) {
        definirUsuarioDev(r.usuario.cracha)
        setUsuarioDevAtivo(r.usuario.cracha)
      }
      chamarApi('/centros-custo').then((rc) => {
        if (rc.sucesso) setCentrosCusto(rc.centrosCusto || [])
      })
    })
  }, [usuarioDevAtivo, versao])

  function trocarPerfilDev(cracha) {
    definirUsuarioDev(cracha)
    definirRegistradoPor('')
    setUsuarioDevAtivo(cracha)
  }

  const papeis = papeisDo(usuario)
  const temPapel = papeis.size > 1 // além de 'todos'
  const veGuarita = papeis.has('gestor') || papeis.has('operador') || papeis.has('leitura')

  useEffect(() => {
    if (!veGuarita) return
    chamarApi('/guarita/painel').then((r) => {
      if (r.sucesso && r.contadores) {
        setContadoresTopo({
          frota: r.contadores.frota_na_rua,
          patio: r.contadores.patio_abertos + r.contadores.canhotos_faltantes,
          pessoas: r.contadores.crachas_vestiario_abertos,
          almoxarifado: r.contadores.almoxarifado_sem_sap,
        })
      }
    })
  }, [veGuarita, versao])

  const abasVisiveis = usuario ? ABAS.filter((a) => a.papeis.some((p) => papeis.has(p))) : []
  const ve = (id) => abasVisiveis.some((a) => a.id === id)

  const abaPadrao = veGuarita ? 'guarita' : papeis.has('expedicao') ? 'frota' : papeis.has('almoxarifado') ? 'almoxarifado' : 'ramais'
  const abaAtual = ve(aba) ? aba : abaPadrao
  const montar = (id) => ve(id) && (abaAtual === id || visitadas.has(id))

  // No celular as abas deslizam de lado: a aba aberta é sempre trazida à vista
  const faixaAbas = useRef(null)
  useEffect(() => {
    const ativa = faixaAbas.current && faixaAbas.current.querySelector('.aba-ativa')
    if (ativa && ativa.scrollIntoView) ativa.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [abaAtual, abasVisiveis.length])
  const atalhoDa = (id) => (atalhoPendente && atalhoPendente.aba === id ? atalhoPendente : null)
  const consumirAtalho = () => setAtalhoPendente(null)

  function abrir(id) {
    setAba(id)
    setVisitadas((v) => new Set(v).add(id))
    guardarAba(id)
  }

  function executarAtalho(cfg) {
    setAtalhoPendente(cfg)
    abrir(cfg.aba)
  }

  const papel = !usuario
    ? ''
    : usuario.gestor
      ? 'TI / Gestão (Acesso Total)'
      : usuario.operador
        ? `${usuario.funcao === 'vigilante' ? 'Vigilante' : usuario.funcao === 'porteiro' ? 'Porteiro' : 'Operador de Guarita'} · ${usuario.posto || ''}`
        : papeis.has('leitura')
          ? Array.isArray(usuario.ccs) && usuario.ccs.length && !usuario.leitura_total
            ? `Supervisor (${usuario.ccs.length === 1 ? usuario.ccs[0] : `${usuario.ccs.length} CCs`}) · consulta`
            : 'Gerência / Supervisão · consulta'
          : usuario.expedicao
            ? 'Expedição · consulta da frota'
            : usuario.almoxarifado
              ? 'Almoxarifado · retiradas fora de hora'
              : 'Sem permissão atribuída'

  const mostraBarraTurno = Boolean(usuario && veGuarita)

  return (
    <>
      <header className="topo">
        <div className="topo-conteudo">
          <a className="marca" href="/" title="Voltar ao Portal de Aplicações">
            <span className="marca-icone">
              <IconeGuarita />
            </span>
            <span className="marca-texto">
              <strong>Controle de Portaria</strong>
              <small>Videplast · Guarita, Frota, Pátio, Almoxarifado e Exceções</small>
            </span>
          </a>
          <div className="topo-direita">
            {perfisDev.length > 0 && (
              <label className="seletor-perfil-dev nao-imprimir" title="Simulador de perfis ativo apenas em homologação local">
                <span>Perfil local:</span>
                <select value={usuario?.cracha || usuarioDevAtivo} onChange={(e) => trocarPerfilDev(e.target.value)}>
                  {perfisDev.map((p) => (
                    <option key={p.cracha} value={p.cracha}>
                      {p.rotulo}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {usuario && (
              <div className="quem">
                <strong>{usuario.nome || usuario.cracha}</strong>
                <span>{papel}</span>
              </div>
            )}
          </div>
        </div>

        {usuario && (
          <nav className="abas" role="tablist">
            <div className="abas-conteudo" ref={faixaAbas}>
              {abasVisiveis.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  role="tab"
                  aria-selected={abaAtual === a.id}
                  className={`aba${abaAtual === a.id ? ' aba-ativa' : ''}`}
                  onClick={() => abrir(a.id)}
                >
                  {a.rotulo}
                  {veGuarita && contadoresTopo[a.id] > 0 && (
                    <span
                      className={`aba-contador${
                        a.id === 'almoxarifado' || a.id === 'pessoas' ? ' aba-contador-alerta' : ''
                      }`}
                    >
                      {contadoresTopo[a.id]}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </nav>
        )}
      </header>

      <div className="pagina">
        <MensagemStatus tipo="erro">{erro}</MensagemStatus>
        {!usuario && !erro && <p className="vazio">Carregando...</p>}

        {mostraBarraTurno && <BarraTurno usuario={usuario} versao={versao} onMudou={mudou} />}

        {usuario && !temPapel && (
          <section className="cartao">
            <h2>Você ainda não tem permissão na Portaria</h2>
            <p className="explicacao">
              Seu usuário entrou pelo Portal, mas não tem nenhum papel nesta plataforma. Peça à TI ou à Gestão Patrimonial para
              cadastrar você em <strong>Cadastros &amp; Equipe</strong> como operador de guarita (porteiro ou vigilante), supervisor,
              gerente, expedição ou almoxarifado. Enquanto isso, a aba <strong>Ramais</strong> fica disponível.
            </p>
          </section>
        )}

        {usuario && (
          <main className="conteudo">
            {montar('guarita') && (
              <div className="painel-aba" hidden={abaAtual !== 'guarita'}>
                <PainelGuarita usuario={usuario} versao={versao} onMudou={mudou} onAtalho={executarAtalho} />
              </div>
            )}

            {montar('frota') && (
              <div className="painel-aba" hidden={abaAtual !== 'frota'}>
                <Frota
                  usuario={usuario}
                  versao={versao}
                  onMudou={mudou}
                  abrirSaidaInicial={Boolean(atalhoDa('frota') && atalhoDa('frota').abrirModal)}
                  placaInicial={atalhoDa('frota') ? atalhoDa('frota').placa || '' : ''}
                  chegadaViagemInicial={atalhoDa('frota') ? atalhoDa('frota').chegadaViagemId || null : null}
                  aoConsumirAtalho={consumirAtalho}
                />
              </div>
            )}

            {montar('ocorrencias') && (
              <div className="painel-aba" hidden={abaAtual !== 'ocorrencias'}>
                <Ocorrencias
                  usuario={usuario}
                  versao={versao}
                  onMudou={mudou}
                  abrirModalInicial={Boolean(atalhoDa('ocorrencias') && atalhoDa('ocorrencias').abrirModal)}
                  aoConsumirAtalho={consumirAtalho}
                />
              </div>
            )}

            {montar('patio') && (
              <div className="painel-aba" hidden={abaAtual !== 'patio'}>
                <Patio
                  usuario={usuario}
                  centrosCusto={centrosCusto}
                  versao={versao}
                  onMudou={mudou}
                  subAbaInicial={atalhoDa('patio') ? atalhoDa('patio').subAba || '' : ''}
                  abrirModalInicial={Boolean(atalhoDa('patio') && atalhoDa('patio').abrirModal)}
                  documentoInicial={atalhoDa('patio') ? atalhoDa('patio').documento || '' : ''}
                  placaInicial={atalhoDa('patio') ? atalhoDa('patio').placa || '' : ''}
                  aoConsumirAtalho={consumirAtalho}
                />
              </div>
            )}

            {montar('pessoas') && (
              <div className="painel-aba" hidden={abaAtual !== 'pessoas'}>
                <Pessoas
                  usuario={usuario}
                  centrosCusto={centrosCusto}
                  versao={versao}
                  onMudou={mudou}
                  tipoInicial={atalhoDa('pessoas') ? atalhoDa('pessoas').tipoPessoa || '' : ''}
                  abrirModalInicial={Boolean(atalhoDa('pessoas') && atalhoDa('pessoas').abrirModal)}
                  crachaInicial={atalhoDa('pessoas') ? atalhoDa('pessoas').cracha || '' : ''}
                  aoConsumirAtalho={consumirAtalho}
                />
              </div>
            )}

            {montar('almoxarifado') && (
              <div className="painel-aba" hidden={abaAtual !== 'almoxarifado'}>
                <Almoxarifado
                  usuario={usuario}
                  centrosCusto={centrosCusto}
                  versao={versao}
                  onMudou={mudou}
                  abrirModalInicial={Boolean(atalhoDa('almoxarifado') && atalhoDa('almoxarifado').abrirModal)}
                  aoConsumirAtalho={consumirAtalho}
                />
              </div>
            )}

            {montar('turnos') && (
              <div className="painel-aba" hidden={abaAtual !== 'turnos'}>
                <Turnos usuario={usuario} versao={versao} onMudou={mudou} />
              </div>
            )}

            {montar('ramais') && (
              <div className="painel-aba" hidden={abaAtual !== 'ramais'}>
                <Ramais usuario={usuario} versao={versao} onMudou={mudou} />
              </div>
            )}

            {montar('relatorios') && (
              <div className="painel-aba" hidden={abaAtual !== 'relatorios'}>
                <Relatorios usuario={usuario} versao={versao} onMudou={mudou} />
              </div>
            )}

            {montar('equipe') && (
              <div className="painel-aba" hidden={abaAtual !== 'equipe'}>
                <Equipe usuario={usuario} versao={versao} onMudou={mudou} />
              </div>
            )}
          </main>
        )}
      </div>
    </>
  )
}

