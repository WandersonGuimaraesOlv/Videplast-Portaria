import { useEffect, useMemo, useState } from 'react'
import { chamarApi, enviarJson, urlApi } from '../../shared/lib/api.js'
import { agoraParaInputLocal, formatarDataHora, formatarNumero, inputLocalParaIso } from '../../shared/lib/formatadores.js'
import { comRegistradoPor } from '../../shared/lib/turno.js'
import MensagemStatus from '../../shared/components/MensagemStatus.jsx'
import Modal from '../../shared/components/Modal.jsx'

function quemRegistrou(item) {
  if (!item || !item.registrado_por_nome) return ''
  const f = String(item.registrado_por_funcao || '')
  return f ? `${item.registrado_por_nome} (${f.charAt(0).toUpperCase()}${f.slice(1)})` : item.registrado_por_nome
}

/** Mês atual (YYYY-MM) na hora LOCAL do navegador (não em UTC). */
function mesAtualLocal() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function textoQuantidade(r) {
  if (r.quantidade_texto) return r.quantidade_texto
  if (r.quantidade === null || r.quantidade === undefined || r.quantidade === '') return '—'
  return `${formatarNumero(r.quantidade)} ${r.unidade_medida || ''}`.trim()
}

function formularioVazio() {
  return {
    codigo_material: '',
    descricao_material: '',
    quantidade: '',
    maquina_equipamento: '',
    solicitante_cracha: '',
    solicitante_nome: '',
    setor: '',
    setor_solicitante: '',
    centro_custo: '',
    autorizador: '',
    nota_sap: '',
    retirado_local: agoraParaInputLocal(),
    observacao: '',
  }
}

export default function Almoxarifado({ usuario, centrosCusto, versao, onMudou, abrirModalInicial = false, aoConsumirAtalho }) {
  const [retiradas, setRetiradas] = useState([])
  const [filtroSap, setFiltroSap] = useState('pendente')
  const [busca, setBusca] = useState('')
  const [erro, setErro] = useState('')
  const [sucesso, setSucesso] = useState('')
  const [mesExportar, setMesExportar] = useState(mesAtualLocal)

  const [modalNovo, setModalNovo] = useState(false)
  const [erroModal, setErroModal] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [form, setForm] = useState(formularioVazio)

  // Registrar retirada: só quem trabalha na guarita (porteiro/vigilante) ou a TI.
  const podeOperar = Boolean(usuario.gestor || usuario.operador)
  // Baixa SAP: gestor ou perfil almoxarifado (docs/ESPECIFICACAO-V2.md).
  const podeBaixarSap = Boolean(usuario.gestor || usuario.almoxarifado)
  const podeExportar = Boolean(usuario.gestor || usuario.leitura_total || usuario.almoxarifado)

  useEffect(() => {
    chamarApi('/almoxarifado').then((r) => {
      if (r.sucesso) {
        setRetiradas(r.retiradas || [])
        setErro('')
      } else setErro(r.erro)
    })
  }, [versao])

  useEffect(() => {
    if (abrirModalInicial && podeOperar) {
      abrirNovaRetirada()
      if (aoConsumirAtalho) aoConsumirAtalho()
    }
  }, [abrirModalInicial, podeOperar])

  async function buscarSolicitante(cracha) {
    const limpo = String(cracha || '').trim()
    if (!limpo) return
    const r = await chamarApi(`/pessoas/cracha/${encodeURIComponent(limpo)}`)
    if (r.sucesso && r.pessoa) {
      setForm((ant) => ({
        ...ant,
        solicitante_nome: r.pessoa.nome || ant.solicitante_nome,
        setor_solicitante: r.pessoa.setor || ant.setor_solicitante,
        setor: ant.setor || r.pessoa.setor || '',
        centro_custo: ant.centro_custo || r.pessoa.centro_custo_sugerido || '',
      }))
    }
  }

  function abrirNovaRetirada() {
    setErroModal('')
    setForm(formularioVazio())
    setModalNovo(true)
  }

  async function salvar(e) {
    e.preventDefault()
    if (!String(form.quantidade).trim()) {
      setErroModal('Informe a quantidade (ex.: 2 UN, 7,5 KG).')
      return
    }
    setSalvando(true)
    setErroModal('')
    const { retirado_local, ...resto } = form
    const r = await enviarJson(
      '/almoxarifado',
      'POST',
      comRegistradoPor({
        ...resto,
        quantidade: String(form.quantidade).trim(),
        retirado_em: inputLocalParaIso(retirado_local),
      })
    )
    setSalvando(false)
    if (!r.sucesso) {
      setErroModal(r.erro)
      return
    }
    setModalNovo(false)
    setSucesso(`Retirada do item ${r.retirada?.codigo_material || form.codigo_material} registrada na fila de conferência SAP.`)
    onMudou()
  }

  async function confirmarBaixaSap(item) {
    const doc = window.prompt(
      `Informe o número da Reserva / Baixa lançada no SAP para o item ${item.codigo_material} (${item.descricao_material}):`,
      item.nota_sap || ''
    )
    if (!doc || !doc.trim()) return
    const r = await enviarJson(`/almoxarifado/${item.id}/baixa-sap`, 'POST', comRegistradoPor({ baixa_sap_documento: doc.trim() }))
    if (!r.sucesso) {
      setErro(r.erro)
      return
    }
    setErro('')
    setSucesso(`Baixa SAP (${r.retirada?.baixa_sap_documento || doc.trim()}) confirmada com sucesso!`)
    onMudou()
  }

  const filtradas = useMemo(() => {
    const termo = busca.trim().toUpperCase()
    return retiradas.filter((r) => {
      if (filtroSap !== 'todas' && r.baixa_sap_status !== filtroSap) return false
      if (!termo) return true
      return `${r.codigo_material} ${r.descricao_material} ${r.maquina_equipamento} ${r.solicitante_nome} ${r.setor} ${r.setor_solicitante || ''} ${r.nota_sap || ''} ${r.baixa_sap_documento} ${r.registrado_por_nome || ''}`
        .toUpperCase()
        .includes(termo)
    })
  }, [retiradas, filtroSap, busca])

  return (
    <section className="cartao">
      <div className="cabecalho-cartao">
        <div>
          <h2>Retirada de Material no Almoxarifado (Fora de Expediente)</h2>
          <p className="explicacao">
            {podeOperar
              ? 'Registra saídas noturnas/finais de semana por código, máquina e setor, mantendo fila visível até o lançamento da baixa no SAP.'
              : 'Consulta das retiradas feitas fora do expediente. Confira, lance no SAP e exporte a planilha do mês.'}
          </p>
        </div>
        {podeOperar && (
          <button type="button" className="botao botao-primario" onClick={abrirNovaRetirada}>
            + Registrar Retirada
          </button>
        )}
      </div>

      <MensagemStatus tipo="erro">{erro}</MensagemStatus>
      <MensagemStatus tipo="sucesso">{sucesso}</MensagemStatus>

      <div className="resumos">
        <button
          type="button"
          className={`resumo-chip${filtroSap === 'pendente' ? ' resumo-chip-ativo' : ''}`}
          onClick={() => setFiltroSap('pendente')}
        >
          <strong>{retiradas.filter((r) => r.baixa_sap_status === 'pendente').length}</strong>
          <span>Aguardando baixa no SAP</span>
        </button>
        <button
          type="button"
          className={`resumo-chip${filtroSap === 'lancado_sap' ? ' resumo-chip-ativo' : ''}`}
          onClick={() => setFiltroSap('lancado_sap')}
        >
          <strong>{retiradas.filter((r) => r.baixa_sap_status === 'lancado_sap').length}</strong>
          <span>Lançadas no SAP</span>
        </button>
        <button
          type="button"
          className={`resumo-chip${filtroSap === 'todas' ? ' resumo-chip-ativo' : ''}`}
          onClick={() => setFiltroSap('todas')}
        >
          <strong>{retiradas.length}</strong>
          <span>Todas as retiradas</span>
        </button>
      </div>

      <div className="filtros">
        <label className="campo campo-busca">
          Buscar por código SAP, material, máquina, solicitante, setor ou nota/documento SAP
          <input type="search" placeholder="Ex.: ROLAMENTO, EXTRUSORA 04, 1005PEXT03..." value={busca} onChange={(e) => setBusca(e.target.value)} />
        </label>
        {podeExportar && (
          <div className="exportar-mes">
            <label className="campo campo-curto">
              Mês da planilha
              <input type="month" value={mesExportar} onChange={(e) => setMesExportar(e.target.value || mesAtualLocal())} />
            </label>
            <a
              className="botao botao-discreto"
              href={urlApi(`/almoxarifado/exportar?mes=${encodeURIComponent(mesExportar || mesAtualLocal())}`)}
              download
            >
              Exportar retiradas (.xlsx)
            </a>
          </div>
        )}
      </div>

      <div className="tabela-rolagem">
        <table className="tabela-itens">
          <thead>
            <tr>
              <th>Código / Material</th>
              <th>Qtd.</th>
              <th>Máquina / Setor</th>
              <th>Solicitante</th>
              <th>Data / Hora</th>
              <th>Registrado por</th>
              <th>Baixa SAP</th>
            </tr>
          </thead>
          <tbody>
            {filtradas.length === 0 && (
              <tr>
                <td colSpan="7" className="vazio">Nenhuma retirada encontrada neste filtro.</td>
              </tr>
            )}
            {filtradas.map((r) => {
              const lancada = r.baixa_sap_status === 'lancado_sap'
              return (
                <tr key={r.id}>
                  <td data-rotulo="Material" className="celula-destaque">
                    <div className="duas-linhas">
                      <strong className="codigo">{r.codigo_material}</strong>
                      <span>{r.descricao_material}</span>
                      {r.observacao && <small className="texto-multilinha">Obs.: {r.observacao}</small>}
                    </div>
                  </td>
                  <td data-rotulo="Quantidade" className="codigo">
                    {textoQuantidade(r)}
                  </td>
                  <td data-rotulo="Máquina / Setor">
                    <div className="duas-linhas">
                      <strong>{r.maquina_equipamento}</strong>
                      <small>
                        {r.setor} {r.centro_custo ? `(${r.centro_custo})` : ''}
                      </small>
                    </div>
                  </td>
                  <td data-rotulo="Solicitante">
                    <div className="duas-linhas">
                      <span>{r.solicitante_nome}</span>
                      <small>
                        Crachá {r.solicitante_cracha}
                        {r.setor_solicitante ? ` · ${r.setor_solicitante}` : ''}
                      </small>
                      {r.autorizador && <small>Aut.: {r.autorizador}</small>}
                    </div>
                  </td>
                  <td data-rotulo="Data / Hora">{formatarDataHora(r.retirado_em)}</td>
                  <td data-rotulo="Registrado por">
                    <span className="quem-registrou">{quemRegistrou(r) || r.portaria || '—'}</span>
                  </td>
                  <td data-rotulo="Baixa SAP">
                    {lancada ? (
                      <div className="duas-linhas">
                        <span className="selo selo-ok">SAP {r.baixa_sap_documento}</span>
                        <small>
                          por {r.baixa_sap_por}
                          {r.baixa_sap_em ? ` · ${formatarDataHora(r.baixa_sap_em)}` : ''}
                        </small>
                      </div>
                    ) : (
                      <div className="duas-linhas">
                        {r.nota_sap && <small>Nota SAP: <span className="codigo">{r.nota_sap}</span></small>}
                        {podeBaixarSap ? (
                          <button type="button" className="botao botao-sucesso botao-pequeno" onClick={() => confirmarBaixaSap(r)}>
                            Informar Doc SAP
                          </button>
                        ) : (
                          <span className="selo selo-atencao">Aguardando SAP</span>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <Modal
        aberto={modalNovo}
        titulo="Retirada Emergencial de Almoxarifado"
        subtitulo="Bipe o código do material e o crachá do colaborador que está retirando a peça."
        aoFechar={() => setModalNovo(false)}
      >
        <MensagemStatus tipo="erro">{erroModal}</MensagemStatus>
        <form className="formulario" onSubmit={salvar}>
          <div className="campos">
            <label className="campo campo-curto">
              Código SAP / Barras *
              <input
                type="text"
                placeholder="Bipe ou digite..."
                value={form.codigo_material}
                onChange={(e) => setForm({ ...form, codigo_material: e.target.value })}
                required
                autoFocus
              />
            </label>
            <label className="campo campo-largo">
              Descrição do Material *
              <input
                type="text"
                placeholder="Ex.: ROLAMENTO 6205 ZZ / RESISTÊNCIA..."
                value={form.descricao_material}
                onChange={(e) => setForm({ ...form, descricao_material: e.target.value })}
                required
              />
            </label>
          </div>

          <div className="campos">
            <label className="campo campo-curto">
              Quantidade *
              <input
                type="text"
                inputMode="text"
                placeholder="Ex.: 2 UN, 7,5 KG"
                value={form.quantidade}
                onChange={(e) => setForm({ ...form, quantidade: e.target.value })}
                required
              />
              <small>Número e unidade juntos</small>
            </label>
            <label className="campo">
              Máquina / Equipamento *
              <input
                type="text"
                placeholder="Ex.: EXTRUSORA 04, IMPRESSORA 02, LAMINADORA..."
                value={form.maquina_equipamento}
                onChange={(e) => setForm({ ...form, maquina_equipamento: e.target.value })}
                required
              />
            </label>
            <label className="campo campo-curto">
              Nota SAP
              <input
                type="text"
                placeholder="Se houver"
                value={form.nota_sap}
                onChange={(e) => setForm({ ...form, nota_sap: e.target.value })}
              />
            </label>
          </div>

          <div className="campos">
            <label className="campo campo-curto">
              Crachá Solicitante *
              <input
                type="text"
                value={form.solicitante_cracha}
                onChange={(e) => setForm({ ...form, solicitante_cracha: e.target.value })}
                onBlur={(e) => buscarSolicitante(e.target.value)}
                required
              />
            </label>
            <label className="campo">
              Nome do Solicitante *
              <input
                type="text"
                value={form.solicitante_nome}
                onChange={(e) => setForm({ ...form, solicitante_nome: e.target.value })}
                required
              />
            </label>
            <label className="campo">
              Setor do Solicitante
              <input
                type="text"
                placeholder="Setor de quem pediu"
                value={form.setor_solicitante}
                onChange={(e) => setForm({ ...form, setor_solicitante: e.target.value })}
              />
            </label>
          </div>

          <div className="campos">
            <label className="campo">
              Centro de Custo de Destino
              <select
                value={form.centro_custo}
                onChange={(e) => {
                  const cc = centrosCusto.find((x) => x.codigo === e.target.value)
                  setForm({ ...form, centro_custo: e.target.value, setor: cc && !form.setor ? cc.nome : form.setor })
                }}
              >
                <option value="">Selecione o CC</option>
                {centrosCusto.map((cc) => (
                  <option key={cc.codigo} value={cc.codigo}>
                    {cc.codigo} — {cc.nome}
                  </option>
                ))}
              </select>
            </label>
            <label className="campo">
              Setor de Destino *
              <input
                type="text"
                value={form.setor}
                onChange={(e) => setForm({ ...form, setor: e.target.value })}
                required
              />
            </label>
          </div>

          <div className="campos">
            <label className="campo">
              Líder / Autorizador
              <input
                type="text"
                value={form.autorizador}
                onChange={(e) => setForm({ ...form, autorizador: e.target.value })}
              />
            </label>
            <label className="campo">
              Data / Hora *
              <input
                type="datetime-local"
                value={form.retirado_local}
                onChange={(e) => setForm({ ...form, retirado_local: e.target.value })}
                required
              />
            </label>
          </div>

          <label className="campo">
            Observação
            <textarea
              placeholder="Ex.: peça retirada para parada da extrusora; falta devolver a embalagem..."
              value={form.observacao}
              onChange={(e) => setForm({ ...form, observacao: e.target.value })}
            />
          </label>

          <div className="acoes-rodape">
            <button type="button" className="botao botao-discreto" onClick={() => setModalNovo(false)}>
              Cancelar
            </button>
            <button type="submit" className="botao botao-primario" disabled={salvando}>
              {salvando ? 'Gravando...' : 'Confirmar Retirada'}
            </button>
          </div>
        </form>
      </Modal>
    </section>
  )
}
