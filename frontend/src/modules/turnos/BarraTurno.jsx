import { useEffect, useMemo, useState } from 'react'
import { chamarApi, enviarJson } from '../../shared/lib/api.js'
import { formatarDataHora } from '../../shared/lib/formatadores.js'
import { aoMudarRegistradoPor, definirRegistradoPor, obterRegistradoPor } from '../../shared/lib/turno.js'
import MensagemStatus from '../../shared/components/MensagemStatus.jsx'
import Modal from '../../shared/components/Modal.jsx'
import RelatorioTurno, { TURNOS, ListaPendencias, imprimirRelatorio } from './RelatorioTurno.jsx'

/** Turno sugerido pelo relógio: 1º 06–14h, 2º 14–22h, 3º 22–06h (ajustável no modal). */
function turnoPelaHora() {
  const h = new Date().getHours()
  if (h >= 6 && h < 14) return '1º Turno'
  if (h >= 14 && h < 22) return '2º Turno'
  return '3º Turno'
}

/**
 * Barra do turno logo abaixo das abas: turno aberto do posto, porteiro e vigilante, e quem está
 * registrando agora (vai como registrado_por em todo lançamento).
 */
export default function BarraTurno({ usuario, versao, onMudou }) {
  const podeOperar = Boolean(usuario.gestor || usuario.operador)
  const [posto, setPosto] = useState(usuario.posto || '')
  const [turno, setTurno] = useState(usuario.turnoAtual || null)
  const [carregado, setCarregado] = useState(false)
  const [erro, setErro] = useState('')
  const [quem, setQuem] = useState(obterRegistradoPor)

  // Abrir turno
  const [modalAbrir, setModalAbrir] = useState(false)
  const [formAbrir, setFormAbrir] = useState({ turno: '', posto: '', porteiro_cracha: '', vigilante_cracha: '', substituto_nome: '', substituto_cracha: '', observacao: '' })
  const [operadores, setOperadores] = useState([])
  const [erroModal, setErroModal] = useState('')
  const [salvando, setSalvando] = useState(false)

  // Fechar turno
  const [modalFechar, setModalFechar] = useState(false)
  const [obsFechar, setObsFechar] = useState('')
  const [relatorioFechado, setRelatorioFechado] = useState(null)
  const [antesDeFechar, setAntesDeFechar] = useState(null)

  useEffect(() => aoMudarRegistradoPor((v) => setQuem(v || '')), [])

  useEffect(() => {
    let ativo = true
    const qs = posto ? `?posto=${encodeURIComponent(posto)}` : ''
    chamarApi(`/turnos/atual${qs}`).then((r) => {
      if (!ativo) return
      setCarregado(true)
      if (r.sucesso) {
        setTurno(r.turno || null)
        setErro('')
      } else {
        setErro(r.erro)
      }
    })
    return () => {
      ativo = false
    }
  }, [versao, posto])

  // Escolha automática de quem registra quando o turno carrega e ninguém foi escolhido (ou a escolha não vale mais)
  useEffect(() => {
    if (!turno || !podeOperar) return
    const tem = { porteiro: Boolean(turno.porteiro_cracha), vigilante: Boolean(turno.vigilante_cracha), substituto: Boolean(turno.substituto_nome) }
    if (quem && tem[quem]) return
    let sugerido = ''
    if (usuario.cracha && usuario.cracha === turno.porteiro_cracha) sugerido = 'porteiro'
    else if (usuario.cracha && usuario.cracha === turno.vigilante_cracha) sugerido = 'vigilante'
    else if (tem[usuario.funcao]) sugerido = usuario.funcao
    else if (tem.porteiro && !tem.vigilante) sugerido = 'porteiro'
    else if (tem.vigilante && !tem.porteiro) sugerido = 'vigilante'
    if (!sugerido && usuario.funcao === 'vigilante' && tem.substituto) sugerido = 'substituto'
    // Escolha que sobrou de outro turno é apagada, para a barra pedir de novo
    if (sugerido || quem) definirRegistradoPor(sugerido)
  }, [turno, podeOperar])

  const listaPorteiros = useMemo(() => operadores.filter((o) => o.ativo !== false && (!o.funcao || o.funcao === 'porteiro')), [operadores])
  const listaVigilantes = useMemo(() => operadores.filter((o) => o.ativo !== false && (!o.funcao || o.funcao === 'vigilante')), [operadores])

  function abrirModalAbrir() {
    setErroModal('')
    setFormAbrir({
      turno: usuario.turno && TURNOS.includes(usuario.turno) ? usuario.turno : turnoPelaHora(),
      posto: posto || usuario.posto || 'Portaria Principal',
      porteiro_cracha: usuario.funcao === 'porteiro' ? usuario.cracha : '',
      vigilante_cracha: usuario.funcao === 'vigilante' ? usuario.cracha : '',
      substituto_nome: '',
      substituto_cracha: '',
      observacao: '',
    })
    setModalAbrir(true)
    if (podeOperar && operadores.length === 0) {
      chamarApi('/turnos/operadores').then((r) => {
        if (r.sucesso) setOperadores(r.operadores || [])
      })
    }
  }

  async function submeterAbrir(e) {
    e.preventDefault()
    if (!formAbrir.porteiro_cracha.trim()) {
      setErroModal('Informe o crachá do porteiro do turno.')
      return
    }
    if (!formAbrir.vigilante_cracha.trim() && !formAbrir.substituto_nome.trim()) {
      setErroModal('Informe o crachá do vigilante ou o nome do vigilante substituto.')
      return
    }
    if (formAbrir.substituto_cracha.trim() && !formAbrir.substituto_nome.trim()) {
      setErroModal('Informe o nome do vigilante substituto.')
      return
    }
    setSalvando(true)
    setErroModal('')
    const r = await enviarJson('/turnos', 'POST', {
      ...formAbrir,
      porteiro_cracha: formAbrir.porteiro_cracha.trim(),
      vigilante_cracha: formAbrir.vigilante_cracha.trim(),
      substituto_nome: formAbrir.substituto_nome.trim(),
      substituto_cracha: formAbrir.substituto_cracha.trim(),
    })
    setSalvando(false)
    if (!r.sucesso) {
      setErroModal(r.erro)
      return
    }
    setModalAbrir(false)
    const novo = r.turno || null
    if (novo) {
      setTurno(novo)
      if (novo.posto && novo.posto !== posto) setPosto(novo.posto)
    }
    onMudou()
  }

  async function submeterFechar(e) {
    e.preventDefault()
    if (!turno) return
    setSalvando(true)
    setErroModal('')
    const r = await enviarJson(`/turnos/${turno.id}/fechar`, 'POST', { observacao: obsFechar })
    setSalvando(false)
    if (!r.sucesso) {
      setErroModal(r.erro)
      return
    }
    setRelatorioFechado(r.relatorio || { turno: r.turno || turno })
    setTurno(null)
    setObsFechar('')
    onMudou()
  }

  function fecharModalFechar() {
    setModalFechar(false)
    setRelatorioFechado(null)
    setErroModal('')
  }

  const nomeOperador = (cracha) => {
    const op = operadores.find((o) => String(o.cracha) === String(cracha).trim())
    return op ? op.nome : ''
  }

  if (!carregado && !turno) return null

  return (
    <section className={`barra-turno${turno ? '' : ' barra-turno-sem'}`} aria-label="Turno da guarita">
      {erro && <MensagemStatus tipo="erro">{erro}</MensagemStatus>}

      {turno ? (
        <>
          <div className="barra-turno-info">
            <strong>
              {turno.turno} · {turno.posto}
            </strong>
            <small>
              Aberto em {formatarDataHora(turno.aberto_em)} · Porteiro: {turno.porteiro_nome || turno.porteiro_cracha || '—'} · Vigilante:{' '}
              {turno.vigilante_nome || turno.vigilante_cracha || '—'}
              {turno.substituto_nome ? ` · Substituto: ${turno.substituto_nome}` : ''}
            </small>
          </div>

          {podeOperar && (
            <div className="barra-turno-quem" role="radiogroup" aria-label="Quem está registrando agora">
              <span>Quem está registrando agora:</span>
              <div className="seletor-duplo">
                <button
                  type="button"
                  role="radio"
                  aria-checked={quem === 'porteiro'}
                  className={quem === 'porteiro' ? 'ativo' : ''}
                  disabled={!turno.porteiro_cracha}
                  onClick={() => definirRegistradoPor('porteiro')}
                >
                  Porteiro ({turno.porteiro_nome || turno.porteiro_cracha || 'sem porteiro'})
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={quem === 'vigilante'}
                  className={quem === 'vigilante' ? 'ativo' : ''}
                  disabled={!turno.vigilante_cracha}
                  onClick={() => definirRegistradoPor('vigilante')}
                >
                  Vigilante ({turno.vigilante_nome || turno.vigilante_cracha || 'sem vigilante'})
                </button>
                {turno.substituto_nome && (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={quem === 'substituto'}
                    className={quem === 'substituto' ? 'ativo' : ''}
                    onClick={() => definirRegistradoPor('substituto')}
                  >
                    Substituto ({turno.substituto_nome})
                  </button>
                )}
              </div>
              {!quem && <small className="aviso-quem">Escolha quem está registrando.</small>}
            </div>
          )}

          {podeOperar && (
            <button
              type="button"
              className="botao botao-discreto botao-pequeno"
              onClick={() => {
                setErroModal('')
                setRelatorioFechado(null)
                setAntesDeFechar(null)
                setModalFechar(true)
                chamarApi(`/turnos/${turno.id}/relatorio`).then((r) => setAntesDeFechar(r.sucesso ? r.relatorio : { erro: r.erro }))
              }}
            >
              Fechar turno
            </button>
          )}
        </>
      ) : (
        <>
          <div className="barra-turno-info">
            <strong>Nenhum turno aberto{posto ? ` na ${posto}` : ''}</strong>
            <small>
              {podeOperar
                ? usuario.gestor && !usuario.operador
                  ? 'A gestão pode registrar sem turno; a guarita precisa abrir o turno (porteiro e vigilante) antes de lançar.'
                  : 'Abra o turno com o porteiro e o vigilante antes de registrar.'
                : 'Consulta: os registros aparecem quando a guarita abrir o turno.'}
            </small>
          </div>
          {podeOperar && (
            <button type="button" className="botao botao-primario botao-pequeno" onClick={abrirModalAbrir}>
              Abrir turno
            </button>
          )}
        </>
      )}

      <Modal
        aberto={modalAbrir}
        titulo="Abrir turno da guarita"
        subtitulo="Um turno aberto por posto. Porteiro e vigilante precisam estar cadastrados (Cadastros & Equipe); o substituto é só digitar."
        aoFechar={() => setModalAbrir(false)}
      >
        <MensagemStatus tipo="erro">{erroModal}</MensagemStatus>
        <form className="formulario" onSubmit={submeterAbrir}>
          <div className="campos">
            <label className="campo campo-curto">
              Turno *
              <select value={formAbrir.turno} onChange={(e) => setFormAbrir({ ...formAbrir, turno: e.target.value })} required>
                {TURNOS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label className="campo">
              Posto *
              <input
                type="text"
                value={formAbrir.posto}
                onChange={(e) => setFormAbrir({ ...formAbrir, posto: e.target.value })}
                required
              />
            </label>
          </div>
          <div className="campos">
            <label className="campo">
              Crachá do porteiro *
              <input
                type="text"
                list={podeOperar ? 'lista-porteiros-turno' : undefined}
                placeholder="Crachá ou login"
                value={formAbrir.porteiro_cracha}
                onChange={(e) => setFormAbrir({ ...formAbrir, porteiro_cracha: e.target.value })}
                required
              />
              {podeOperar && (
                <datalist id="lista-porteiros-turno">
                  {listaPorteiros.map((o) => (
                    <option key={o.cracha} value={o.cracha}>
                      {o.nome}
                    </option>
                  ))}
                </datalist>
              )}
              <small>
                {nomeOperador(formAbrir.porteiro_cracha) ||
                  (formAbrir.porteiro_cracha && formAbrir.porteiro_cracha === usuario.cracha ? usuario.nome : 'O sistema confere o cadastro ao salvar.')}
              </small>
            </label>
            <label className="campo">
              Crachá do vigilante *
              <input
                type="text"
                list={podeOperar ? 'lista-vigilantes-turno' : undefined}
                placeholder="Crachá ou login"
                value={formAbrir.vigilante_cracha}
                onChange={(e) => setFormAbrir({ ...formAbrir, vigilante_cracha: e.target.value })}
                required={!formAbrir.substituto_nome.trim()}
              />
              {podeOperar && (
                <datalist id="lista-vigilantes-turno">
                  {listaVigilantes.map((o) => (
                    <option key={o.cracha} value={o.cracha}>
                      {o.nome}
                    </option>
                  ))}
                </datalist>
              )}
              <small>
                {nomeOperador(formAbrir.vigilante_cracha) ||
                  (formAbrir.vigilante_cracha && formAbrir.vigilante_cracha === usuario.cracha ? usuario.nome : 'O sistema confere o cadastro ao salvar.')}
              </small>
            </label>
          </div>
          <div className="campos">
            <label className="campo">
              Vigilante substituto (se houver)
              <input
                type="text"
                placeholder="Nome completo"
                value={formAbrir.substituto_nome}
                onChange={(e) => setFormAbrir({ ...formAbrir, substituto_nome: e.target.value })}
                required={Boolean(formAbrir.substituto_cracha.trim())}
              />
              <small>Sem cadastro: digite o nome. Cobre a falta do vigilante ou parte do turno.</small>
            </label>
            <label className="campo campo-curto">
              Crachá do substituto
              <input
                type="text"
                placeholder="Opcional"
                value={formAbrir.substituto_cracha}
                onChange={(e) => setFormAbrir({ ...formAbrir, substituto_cracha: e.target.value })}
              />
            </label>
          </div>
          <label className="campo">
            Observação (opcional)
            <textarea
              placeholder="Ex.: recebi o turno com 2 veículos na rua e chave da portaria 2 com o vigilante"
              value={formAbrir.observacao}
              onChange={(e) => setFormAbrir({ ...formAbrir, observacao: e.target.value })}
            />
          </label>
          <div className="acoes-rodape">
            <button type="button" className="botao botao-discreto" onClick={() => setModalAbrir(false)}>
              Cancelar
            </button>
            <button type="submit" className="botao botao-primario" disabled={salvando}>
              {salvando ? 'Abrindo...' : 'Abrir turno'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        aberto={modalFechar}
        titulo={relatorioFechado ? 'Relatório do turno' : 'Fechar turno'}
        subtitulo={relatorioFechado ? 'Turno fechado. Imprima ou consulte depois na aba Turnos.' : 'Depois de fechar, o relatório do turno aparece aqui.'}
        aoFechar={fecharModalFechar}
      >
        <MensagemStatus tipo="erro">{erroModal}</MensagemStatus>
        {relatorioFechado ? (
          <>
            <RelatorioTurno relatorio={relatorioFechado} />
            <div className="acoes-rodape nao-imprimir">
              <button type="button" className="botao botao-discreto" onClick={imprimirRelatorio}>
                Imprimir
              </button>
              <button type="button" className="botao botao-primario" onClick={fecharModalFechar}>
                Concluir
              </button>
            </div>
          </>
        ) : (
          <form className="formulario" onSubmit={submeterFechar}>
            {turno && (
              <p className="explicacao" style={{ margin: 0 }}>
                {turno.turno} · {turno.posto} · aberto em {formatarDataHora(turno.aberto_em)}
              </p>
            )}
            <div>
              <h4>Pendências em aberto (todos os turnos)</h4>
              {!antesDeFechar && <p className="vazio">Carregando pendências...</p>}
              {antesDeFechar && antesDeFechar.erro && <MensagemStatus tipo="erro">Não consegui listar as pendências: {antesDeFechar.erro}</MensagemStatus>}
              {antesDeFechar && !antesDeFechar.erro && <ListaPendencias relatorio={antesDeFechar} />}
            </div>
            <label className="campo">
              Observação de passagem de turno
              <textarea
                placeholder="Ex.: ficou 1 caminhão no pátio aguardando NF; ronda das 05h feita sem alterações"
                value={obsFechar}
                onChange={(e) => setObsFechar(e.target.value)}
                autoFocus
              />
            </label>
            <div className="acoes-rodape">
              <button type="button" className="botao botao-discreto" onClick={fecharModalFechar}>
                Voltar
              </button>
              <button type="submit" className="botao botao-primario" disabled={salvando}>
                {salvando ? 'Fechando...' : 'Fechar turno e ver relatório'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </section>
  )
}
