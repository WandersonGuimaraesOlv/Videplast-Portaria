import { useEffect, useMemo, useState } from 'react'
import { chamarApi, enviarJson } from '../../shared/lib/api.js'
import {
  ROTULO_CATEGORIA_PATIO,
  agoraParaInputLocal,
  formatarDataHora,
  inputLocalParaIso,
} from '../../shared/lib/formatadores.js'
import { comRegistradoPor } from '../../shared/lib/turno.js'
import MensagemStatus from '../../shared/components/MensagemStatus.jsx'
import Modal from '../../shared/components/Modal.jsx'

const TIPOS_OPERACAO = [
  ['coleta', 'Coleta'],
  ['entrega', 'Entrega'],
  ['transferencia', 'Transferência'],
  ['residuos', 'Resíduos'],
  ['servico', 'Serviço'],
  ['outro', 'Outro'],
]
const ROTULO_OPERACAO = Object.fromEntries(TIPOS_OPERACAO)

const CANAIS_AUTORIZACAO = [
  ['whatsapp', 'WhatsApp'],
  ['email', 'E-mail'],
  ['pessoalmente', 'Pessoalmente'],
  ['telefone', 'Telefone'],
  ['outro', 'Outro'],
]
const ROTULO_CANAL = Object.fromEntries(CANAIS_AUTORIZACAO)

const TURNOS_ONIBUS = ['1º Turno (06:00)', '2º Turno (14:00)', '3º Turno (22:00)', 'Administrativo (07:30)']
/** Horário que aparece no rótulo do turno: "2º Turno (14:00)" -> "14:00". */
const horarioDoTurno = (rotulo) => (/\((\d{1,2}:\d{2})\)/.exec(rotulo || '') || [])[1] || ''

function quemRegistrou(item) {
  if (!item || !item.registrado_por_nome) return ''
  const f = String(item.registrado_por_funcao || '')
  return f ? `${item.registrado_por_nome} (${f.charAt(0).toUpperCase()}${f.slice(1)})` : item.registrado_por_nome
}

/**
 * Números de NF a partir de texto ("123/456", "123, 456") ou chave de 44 dígitos (a NF fica nas posições 26 a 34).
 * Mesma regra da API: só números, sem zeros à esquerda, sem repetir.
 */
function extrairNfs(entrada) {
  const saida = []
  const adicionar = (n) => {
    if (n && n !== '0' && !saida.includes(n)) saida.push(n)
  }
  for (const parte of String(entrada ?? '').split(/[\/,;\n]+/)) {
    const digitosParte = parte.replace(/\D/g, '')
    if (digitosParte.length === 44) {
      adicionar(String(Number(digitosParte.slice(25, 34))))
      continue
    }
    for (const pedaco of parte.split(/\s+/)) {
      const digitos = pedaco.replace(/\D/g, '')
      if (!digitos) continue
      adicionar(digitos.length === 44 ? String(Number(digitos.slice(25, 34))) : String(Number(digitos)))
    }
  }
  return saida
}

/** Primeira chave de 44 dígitos encontrada no texto (para guardar a chave da NF-e). */
function primeiraChave(texto) {
  for (const parte of String(texto ?? '').split(/[\/,;\n]+/)) {
    const d = parte.replace(/\D/g, '')
    if (d.length === 44) return d
  }
  return ''
}

function nfsDoCanhoto(c) {
  return Array.isArray(c.numeros_nf) ? c.numeros_nf.map(String) : []
}

/** NFs que faltam voltar: usa `faltando` da API; se não vier, calcula. */
function faltandoDoCanhoto(c) {
  if (Array.isArray(c.faltando)) return c.faltando.map(String)
  const entregues = Array.isArray(c.numeros_nf_entregues) ? c.numeros_nf_entregues.map(String) : []
  return nfsDoCanhoto(c).filter((n) => !entregues.includes(n))
}

function entradaVazia(categoria = 'terceiro_carga') {
  return {
    categoria,
    nome_pessoa: '',
    documento_pessoa: '',
    empresa: categoria === 'videira' ? 'VIDEPLAST VIDEIRA' : '',
    placa: '',
    destino_setor: categoria === 'onibus' ? 'Transporte de Turno' : '',
    centro_custo: '',
    numero_sap_sige: '',
    autorizador: '',
    autorizacao_canal: '',
    tipo_operacao: categoria === 'videira' ? 'transferencia' : '',
    cracha_provisorio: '',
    aso_integracao_valida: true,
    lgpd_aceito: true,
    turno_onibus: TURNOS_ONIBUS[0],
    horario_previsto: horarioDoTurno(TURNOS_ONIBUS[0]),
    entrada_local: agoraParaInputLocal(),
    observacao: '',
  }
}

function canhotoVazio(documentoPre = '') {
  const doc = String(documentoPre || '').trim()
  const soDigitos = doc.replace(/\D/g, '')
  const ehNumero = doc && (soDigitos.length === 44 || /^[\d\s.\/,;-]+$/.test(doc))
  return {
    numeros_texto: ehNumero ? doc : '',
    documento: ehNumero ? '' : doc,
    placa: '',
    motorista_nome: '',
    cliente: '',
    qtd_total: 1,
    qtd_entregue: 0,
    observacao: '',
  }
}

export default function Patio({
  usuario,
  centrosCusto,
  versao,
  onMudou,
  subAbaInicial = '',
  abrirModalInicial = false,
  documentoInicial = '',
  atalho = null,
  aoConsumirAtalho,
}) {
  const [subAba, setSubAba] = useState('terceiros') // terceiros | visitantes | onibus | canhotos | nf_pendentes
  const [acessos, setAcessos] = useState([])
  const [canhotos, setCanhotos] = useState([])
  const [pendentes, setPendentes] = useState([])
  const [erro, setErro] = useState('')
  const [sucesso, setSucesso] = useState('')
  const [busca, setBusca] = useState('')

  const [modalPatio, setModalPatio] = useState(false)
  const [formPatio, setFormPatio] = useState(() => entradaVazia())

  // Saída do pátio com hora informada
  const [itemSaida, setItemSaida] = useState(null)
  const [formSaida, setFormSaida] = useState({ saida_local: '', observacao: '' })

  // Canhoto avulso
  const [modalCanhoto, setModalCanhoto] = useState(false)
  const [formCanhoto, setFormCanhoto] = useState(() => canhotoVazio())

  // Baixa de canhoto (marca as NFs que voltaram)
  const [canhotoBaixa, setCanhotoBaixa] = useState(null)
  const [formBaixa, setFormBaixa] = useState({ marcadas: [], qtd: '', recebido_local: '', observacao: '', bip: '' })

  const [erroModal, setErroModal] = useState('')
  const [salvando, setSalvando] = useState(false)

  const podeOperar = Boolean(usuario.gestor || usuario.operador)
  const documentoAtalho = documentoInicial || (atalho && atalho.documento) || ''

  useEffect(() => {
    Promise.all([chamarApi('/patio'), chamarApi('/canhotos'), chamarApi('/canhotos?status=pendentes')]).then(
      ([rPatio, rCanhotos, rPendentes]) => {
        if (rPatio.sucesso) {
          setAcessos(rPatio.acessos || [])
          setErro('')
        } else setErro(rPatio.erro)
        if (rCanhotos.sucesso) setCanhotos(rCanhotos.canhotos || [])
        if (rPendentes.sucesso) setPendentes(rPendentes.canhotos || [])
      }
    )
  }, [versao])

  useEffect(() => {
    if (subAbaInicial) setSubAba(subAbaInicial)
    if (abrirModalInicial && podeOperar) {
      if (subAbaInicial === 'canhotos' || subAbaInicial === 'nf_pendentes' || documentoAtalho) abrirNovoCanhoto(documentoAtalho)
      else abrirNovaEntrada(subAbaInicial === 'visitantes' ? 'visitante' : subAbaInicial === 'onibus' ? 'onibus' : 'terceiro_carga')
      if (aoConsumirAtalho) aoConsumirAtalho()
    }
  }, [subAbaInicial, abrirModalInicial, podeOperar, documentoAtalho])

  function abrirNovaEntrada(catPadrao = 'terceiro_carga') {
    setErroModal('')
    setFormPatio(entradaVazia(catPadrao))
    setModalPatio(true)
  }

  function abrirNovoCanhoto(documentoPre = '') {
    setErroModal('')
    setFormCanhoto(canhotoVazio(documentoPre))
    setModalCanhoto(true)
  }

  function trocarCategoria(categoria) {
    setFormPatio((ant) => ({
      ...ant,
      categoria,
      empresa: categoria === 'videira' && !ant.empresa ? 'VIDEPLAST VIDEIRA' : ant.empresa,
      tipo_operacao: categoria === 'videira' && !ant.tipo_operacao ? 'transferencia' : ant.tipo_operacao,
      destino_setor:
        categoria === 'onibus' && !ant.destino_setor
          ? 'Transporte de Turno'
          : ant.categoria === 'onibus' && ant.destino_setor === 'Transporte de Turno'
            ? ''
            : ant.destino_setor,
    }))
  }

  async function salvarEntradaPatio(e) {
    e.preventDefault()
    setSalvando(true)
    setErroModal('')
    const { entrada_local, ...resto } = formPatio
    const corpo = { ...resto, entrada_em: inputLocalParaIso(entrada_local) }
    if (corpo.categoria === 'onibus') {
      corpo.tipo_operacao = ''
      corpo.autorizacao_canal = ''
    } else {
      corpo.turno_onibus = ''
      corpo.horario_previsto = ''
    }
    const r = await enviarJson('/patio/entrada', 'POST', comRegistradoPor(corpo))
    setSalvando(false)
    if (!r.sucesso) {
      setErroModal(r.erro)
      return
    }
    setModalPatio(false)
    const cat = (r.acesso && r.acesso.categoria) || corpo.categoria
    setSucesso(`Entrada registrada no pátio (${ROTULO_CATEGORIA_PATIO[cat] || cat}).`)
    onMudou()
  }

  function abrirSaida(item) {
    setErroModal('')
    setFormSaida({ saida_local: agoraParaInputLocal(), observacao: '' })
    setItemSaida(item)
  }

  async function registrarSaida(e) {
    e.preventDefault()
    if (!itemSaida) return
    const saidaIso = inputLocalParaIso(formSaida.saida_local)
    if (!saidaIso) {
      setErroModal('Informe a data e a hora da saída.')
      return
    }
    if (itemSaida.entrada_em && new Date(saidaIso).getTime() < new Date(itemSaida.entrada_em).getTime()) {
      setErroModal('A saída não pode ser anterior à entrada.')
      return
    }
    setSalvando(true)
    setErroModal('')
    const r = await enviarJson(
      `/patio/${itemSaida.id}/saida`,
      'POST',
      comRegistradoPor({ saida_em: saidaIso, observacao: formSaida.observacao })
    )
    setSalvando(false)
    if (!r.sucesso) {
      setErroModal(r.erro)
      return
    }
    setSucesso(`Saída do pátio registrada${itemSaida.placa ? ` (${itemSaida.placa})` : ''}.`)
    setItemSaida(null)
    onMudou()
  }

  // ---------- Canhoto avulso ----------
  const nfsCanhoto = useMemo(() => extrairNfs(formCanhoto.numeros_texto), [formCanhoto.numeros_texto])

  // NF digitada/bipada que já está pendente em outro canhoto (o certo é dar baixa nele, não criar outro).
  const pendenteCorrespondente = useMemo(() => {
    if (!modalCanhoto || nfsCanhoto.length === 0) return null
    for (const c of pendentes) {
      const falta = faltandoDoCanhoto(c)
      const nf = nfsCanhoto.find((n) => falta.includes(n))
      if (nf) return { canhoto: c, nf }
    }
    return null
  }, [modalCanhoto, nfsCanhoto, pendentes])

  /** Enter no campo de NFs (o leitor USB manda Enter depois da chave): organiza a lista e não envia o formulário. */
  function organizarNfs(e) {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const nfs = extrairNfs(formCanhoto.numeros_texto)
    setFormCanhoto((ant) => ({
      ...ant,
      numeros_texto: nfs.length ? `${nfs.join(' / ')} / ` : '',
      chave_nfe: ant.chave_nfe || primeiraChave(ant.numeros_texto),
    }))
  }

  function removerNf(nf) {
    const restantes = nfsCanhoto.filter((n) => n !== nf)
    setFormCanhoto((ant) => ({ ...ant, numeros_texto: restantes.length ? `${restantes.join(' / ')} / ` : '' }))
  }

  async function salvarCanhoto(e) {
    e.preventDefault()
    const documento = formCanhoto.documento.trim()
    if (nfsCanhoto.length === 0 && !documento) {
      setErroModal('Informe pelo menos uma NF (ou bipe a chave de 44 dígitos) ou o número do documento/romaneio.')
      return
    }
    setSalvando(true)
    setErroModal('')
    const chave = formCanhoto.chave_nfe || primeiraChave(formCanhoto.numeros_texto)
    const corpo = {
      documento: documento || chave || nfsCanhoto.join('/'),
      numeros_nf: nfsCanhoto,
      placa: formCanhoto.placa,
      motorista_nome: formCanhoto.motorista_nome,
      cliente: formCanhoto.cliente,
      qtd_total: nfsCanhoto.length || Number(formCanhoto.qtd_total) || 1,
      qtd_entregue: nfsCanhoto.length ? 0 : Number(formCanhoto.qtd_entregue) || 0,
      observacao: formCanhoto.observacao,
    }
    if (chave) corpo.chave_nfe = chave
    const r = await enviarJson('/canhotos', 'POST', comRegistradoPor(corpo))
    setSalvando(false)
    if (!r.sucesso) {
      setErroModal(r.erro)
      return
    }
    setModalCanhoto(false)
    const nfsTexto = r.canhoto && Array.isArray(r.canhoto.numeros_nf) && r.canhoto.numeros_nf.length
      ? r.canhoto.numeros_nf.join(', ')
      : (r.canhoto && r.canhoto.documento) || corpo.documento
    setSucesso(`Canhoto registrado (NF ${nfsTexto}).`)
    onMudou()
  }

  // ---------- Baixa de canhoto ----------
  function abrirBaixa(c, nfMarcada = '') {
    setErroModal('')
    const falta = faltandoDoCanhoto(c)
    setFormBaixa({
      marcadas: nfMarcada && falta.includes(nfMarcada) ? [nfMarcada] : [],
      qtd: '',
      recebido_local: agoraParaInputLocal(),
      observacao: '',
      bip: '',
    })
    setModalCanhoto(false)
    setCanhotoBaixa(c)
  }

  function alternarNf(nf) {
    setFormBaixa((ant) => ({
      ...ant,
      marcadas: ant.marcadas.includes(nf) ? ant.marcadas.filter((n) => n !== nf) : [...ant.marcadas, nf],
    }))
  }

  /** Bipar a chave (ou digitar a NF) no modal de baixa marca a caixa correspondente. */
  function biparNaBaixa(e) {
    if (e.key !== 'Enter') return
    e.preventDefault()
    if (!canhotoBaixa) return
    const falta = faltandoDoCanhoto(canhotoBaixa)
    const lidas = extrairNfs(formBaixa.bip)
    const encontradas = lidas.filter((n) => falta.includes(n))
    const fora = lidas.filter((n) => !falta.includes(n))
    setFormBaixa((ant) => ({
      ...ant,
      bip: '',
      marcadas: [...ant.marcadas, ...encontradas.filter((n) => !ant.marcadas.includes(n))],
    }))
    setErroModal(fora.length ? `NF ${fora.join(', ')} não está entre as que faltam neste canhoto.` : '')
  }

  async function salvarBaixa(e) {
    e.preventDefault()
    if (!canhotoBaixa) return
    const falta = faltandoDoCanhoto(canhotoBaixa)
    const corpo = {
      recebido_em: inputLocalParaIso(formBaixa.recebido_local),
      observacao: formBaixa.observacao,
    }
    if (falta.length > 0) {
      if (formBaixa.marcadas.length === 0) {
        setErroModal('Marque as NFs cujo canhoto voltou.')
        return
      }
      corpo.numeros_entregues = formBaixa.marcadas
    } else {
      const restante = Math.max(0, (Number(canhotoBaixa.qtd_total) || 0) - (Number(canhotoBaixa.qtd_entregue) || 0))
      const qtd = Number(formBaixa.qtd)
      if (!Number.isInteger(qtd) || qtd < 1 || (restante > 0 && qtd > restante)) {
        setErroModal(`Informe quantos canhotos voltaram agora (1 a ${restante || 1}).`)
        return
      }
      corpo.qtd_entregue = qtd
    }
    setSalvando(true)
    setErroModal('')
    const r = await enviarJson(`/canhotos/${canhotoBaixa.id}/baixa`, 'POST', comRegistradoPor(corpo))
    setSalvando(false)
    if (!r.sucesso) {
      setErroModal(r.erro)
      return
    }
    const atual = r.canhoto || {}
    const aindaFalta = faltandoDoCanhoto(atual)
    setSucesso(
      corpo.numeros_entregues
        ? `Baixa das NFs ${corpo.numeros_entregues.join(', ')} registrada.${aindaFalta.length ? ` Ainda faltam: ${aindaFalta.join(', ')}.` : ' Canhoto completo.'}`
        : `Baixa registrada${atual.qtd_total ? `: ${atual.qtd_entregue}/${atual.qtd_total} entregues` : ''}.`
    )
    setCanhotoBaixa(null)
    onMudou()
  }

  // ---------- Filtros ----------
  const termoBusca = busca.trim().toUpperCase()
  const nfsBusca = useMemo(() => {
    const d = busca.replace(/\D/g, '')
    return d.length === 44 ? extrairNfs(d) : []
  }, [busca])

  const acessosFiltrados = useMemo(() => {
    return acessos.filter((a) => {
      if (subAba === 'terceiros' && a.categoria !== 'terceiro_carga' && a.categoria !== 'videira') return false
      if (subAba === 'visitantes' && a.categoria !== 'visitante') return false
      if (subAba === 'onibus' && a.categoria !== 'onibus') return false
      if (termoBusca) {
        const texto = `${a.placa} ${a.nome_pessoa} ${a.empresa} ${a.numero_sap_sige} ${a.destino_setor} ${a.observacao || ''} ${a.registrado_por_nome || ''}`.toUpperCase()
        if (!texto.includes(termoBusca)) return false
      }
      return true
    })
  }, [acessos, subAba, termoBusca])

  function canhotoBate(c) {
    if (!termoBusca) return true
    const nfs = nfsDoCanhoto(c)
    if (nfsBusca.length) return nfsBusca.some((n) => nfs.includes(n) || String(c.documento) === n)
    return `${c.documento} ${c.chave_nfe || ''} ${nfs.join(' ')} ${c.motorista_nome} ${c.placa} ${c.cliente || ''}`
      .toUpperCase()
      .includes(termoBusca)
  }

  const canhotosFiltrados = useMemo(() => canhotos.filter(canhotoBate), [canhotos, termoBusca, nfsBusca])
  const pendentesFiltrados = useMemo(() => pendentes.filter(canhotoBate), [pendentes, termoBusca, nfsBusca])

  const totalNfsPendentes = useMemo(
    () =>
      pendentes.reduce((soma, c) => {
        const falta = faltandoDoCanhoto(c)
        return soma + (falta.length || Math.max(0, (Number(c.qtd_total) || 0) - (Number(c.qtd_entregue) || 0)))
      }, 0),
    [pendentes]
  )

  const ehCanhotos = subAba === 'canhotos' || subAba === 'nf_pendentes'

  function celulaNfs(c, { soFaltando = false } = {}) {
    const nfs = nfsDoCanhoto(c)
    const falta = faltandoDoCanhoto(c)
    const lista = soFaltando ? falta : nfs
    return (
      <div className="duas-linhas">
        {lista.length > 0 ? (
          <div className="lista-nfs">
            {lista.map((n) => (
              <span key={n} className={`nf-chip${!soFaltando && !falta.includes(n) ? ' nf-chip-ok' : ''}`}>
                {n}
              </span>
            ))}
          </div>
        ) : (
          <strong className="codigo">NF/DOC {c.documento}</strong>
        )}
        {soFaltando && nfs.length > falta.length && <small>Já voltaram: {nfs.filter((n) => !falta.includes(n)).join(', ')}</small>}
        {lista.length > 0 && c.documento && !nfs.includes(String(c.documento)) && <small>Doc.: {c.documento}</small>}
        {c.chave_nfe && (
          <small className="codigo">
            Chave: {c.chave_nfe.slice(0, 12)}...{c.chave_nfe.slice(-6)}
          </small>
        )}
      </div>
    )
  }

  const faltaBaixa = canhotoBaixa ? faltandoDoCanhoto(canhotoBaixa) : []
  const restanteBaixa = canhotoBaixa
    ? Math.max(0, (Number(canhotoBaixa.qtd_total) || 0) - (Number(canhotoBaixa.qtd_entregue) || 0))
    : 0

  return (
    <section className="cartao">
      <div className="cabecalho-cartao">
        <div>
          <h2>Pátio, Terceiros (SAP/SIGE), Visitantes, Ônibus e Canhotos NF</h2>
          <p className="explicacao">
            Unifica as abas Videira e Terceiros, Visitantes, Controle de Ônibus e Controle de Canhotos de NF.
          </p>
        </div>
        {podeOperar && (
          <div className="acoes">
            <button
              type="button"
              className="botao botao-primario"
              onClick={() =>
                ehCanhotos
                  ? abrirNovoCanhoto()
                  : abrirNovaEntrada(subAba === 'visitantes' ? 'visitante' : subAba === 'onibus' ? 'onibus' : 'terceiro_carga')
              }
            >
              {ehCanhotos ? '+ Lançar Canhoto Avulso' : '+ Registrar Entrada no Pátio'}
            </button>
          </div>
        )}
      </div>

      <MensagemStatus tipo="erro">{erro}</MensagemStatus>
      <MensagemStatus tipo="sucesso">{sucesso}</MensagemStatus>

      <div className="resumos">
        <button
          type="button"
          className={`resumo-chip${subAba === 'terceiros' ? ' resumo-chip-ativo' : ''}`}
          onClick={() => setSubAba('terceiros')}
        >
          <strong>{acessos.filter((a) => (a.categoria === 'terceiro_carga' || a.categoria === 'videira') && a.status === 'no_patio').length}</strong>
          <span>Videira & Terceiros no pátio</span>
        </button>
        <button
          type="button"
          className={`resumo-chip${subAba === 'visitantes' ? ' resumo-chip-ativo' : ''}`}
          onClick={() => setSubAba('visitantes')}
        >
          <strong>{acessos.filter((a) => a.categoria === 'visitante' && a.status === 'no_patio').length}</strong>
          <span>Visitantes / Prestadores ativos</span>
        </button>
        <button
          type="button"
          className={`resumo-chip${subAba === 'onibus' ? ' resumo-chip-ativo' : ''}`}
          onClick={() => setSubAba('onibus')}
        >
          <strong>{acessos.filter((a) => a.categoria === 'onibus').length}</strong>
          <span>Controle de Ônibus (Turnos)</span>
        </button>
        <button
          type="button"
          className={`resumo-chip${subAba === 'nf_pendentes' ? ' resumo-chip-ativo' : ''}${totalNfsPendentes > 0 && subAba !== 'nf_pendentes' ? ' resumo-chip-alerta' : ''}`}
          onClick={() => setSubAba('nf_pendentes')}
        >
          <strong>{totalNfsPendentes}</strong>
          <span>NFs pendentes de canhoto</span>
        </button>
        <button
          type="button"
          className={`resumo-chip${subAba === 'canhotos' ? ' resumo-chip-ativo' : ''}`}
          onClick={() => setSubAba('canhotos')}
        >
          <strong>{canhotos.length}</strong>
          <span>Todos os canhotos NF</span>
        </button>
      </div>

      <div className="filtros">
        <label className="campo campo-busca">
          {ehCanhotos
            ? 'Buscar por NF, chave de 44 dígitos, motorista ou placa'
            : 'Busca rápida (placa, SAP/SIGE, motorista, empresa ou setor)'}
          <input
            type="search"
            placeholder="Digite ou passe o leitor de código de barras..."
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
          />
        </label>
      </div>

      {subAba === 'nf_pendentes' && (
        <div className="tabela-rolagem">
          <table className="tabela-itens">
            <thead>
              <tr>
                <th>NFs que faltam</th>
                <th>Motorista / Placa</th>
                <th>Origem</th>
                <th>Voltaram / Total</th>
                <th>Registrado por</th>
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              {pendentesFiltrados.length === 0 && (
                <tr>
                  <td colSpan="6" className="vazio">
                    {termoBusca ? 'Nenhuma NF pendente para esta busca.' : 'Nenhuma NF pendente de canhoto.'}
                  </td>
                </tr>
              )}
              {pendentesFiltrados.map((c) => (
                <tr key={c.id}>
                  <td data-rotulo="NFs que faltam" className="celula-destaque">
                    {celulaNfs(c, { soFaltando: true })}
                  </td>
                  <td data-rotulo="Motorista / Placa">
                    <div className="duas-linhas">
                      <strong>{c.motorista_nome || '—'}</strong>
                      <small>{c.placa || 'Sem placa vinculada'}</small>
                    </div>
                  </td>
                  <td data-rotulo="Origem">
                    <div className="duas-linhas">
                      <span>{c.viagem_id ? `Viagem #${c.viagem_id}` : 'Canhoto avulso'}</span>
                      <small>{formatarDataHora(c.criado_em)}</small>
                      {c.cliente && <small>{c.cliente}</small>}
                    </div>
                  </td>
                  <td data-rotulo="Voltaram / Total" className="codigo">
                    {c.qtd_entregue ?? 0} / {c.qtd_total ?? nfsDoCanhoto(c).length}
                  </td>
                  <td data-rotulo="Registrado por">
                    <span className="quem-registrou">{quemRegistrou(c) || '—'}</span>
                  </td>
                  <td data-rotulo="Ações">
                    {podeOperar ? (
                      <button type="button" className="botao botao-sucesso botao-pequeno" onClick={() => abrirBaixa(c, nfsBusca[0] || '')}>
                        Dar baixa
                      </button>
                    ) : (
                      <span className={`selo ${c.status === 'parcial' ? 'selo-atencao' : 'selo-ruim'}`}>
                        {c.status === 'parcial' ? 'Parcial' : 'Pendente'}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {subAba === 'canhotos' && (
        <div className="tabela-rolagem">
          <table className="tabela-itens">
            <thead>
              <tr>
                <th>NFs / Documento</th>
                <th>Motorista / Placa</th>
                <th>Cliente</th>
                <th>Entregues / Total</th>
                <th>Registrado por</th>
                <th>Status</th>
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              {canhotosFiltrados.length === 0 && (
                <tr>
                  <td colSpan="7" className="vazio">Nenhum controle de canhoto encontrado.</td>
                </tr>
              )}
              {canhotosFiltrados.map((c) => {
                const faltam = Math.max(0, (Number(c.qtd_total) || 0) - (Number(c.qtd_entregue) || 0))
                return (
                  <tr key={c.id}>
                    <td data-rotulo="NFs / Doc" className="celula-destaque">
                      {celulaNfs(c)}
                    </td>
                    <td data-rotulo="Motorista / Placa">
                      <div className="duas-linhas">
                        <strong>{c.motorista_nome}</strong>
                        <small>{c.placa || 'Sem placa vinculada'}</small>
                      </div>
                    </td>
                    <td data-rotulo="Cliente">{c.cliente || '—'}</td>
                    <td data-rotulo="Conferência" className="codigo">
                      {c.qtd_entregue} / {c.qtd_total} {faltam > 0 ? `(faltam ${faltam})` : ''}
                    </td>
                    <td data-rotulo="Registrado por">
                      <span className="quem-registrou">{quemRegistrou(c) || '—'}</span>
                    </td>
                    <td data-rotulo="Status">
                      <span className={`selo ${c.status === 'completo' ? 'selo-ok' : c.status === 'parcial' ? 'selo-atencao' : 'selo-ruim'}`}>
                        {c.status === 'completo' ? 'Entregue' : c.status === 'parcial' ? 'Parcial' : 'Pendente'}
                      </span>
                    </td>
                    <td data-rotulo="Ações">
                      {podeOperar && c.status !== 'completo' && (
                        <button type="button" className="botao botao-sucesso botao-pequeno" onClick={() => abrirBaixa(c)}>
                          Dar baixa
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {!ehCanhotos && (
        <div className="tabela-rolagem">
          <table className="tabela-itens">
            <thead>
              <tr>
                <th>Tipo / Placa</th>
                <th>Motorista / Visitante</th>
                <th>Destino / Operação</th>
                <th>SAP/SIGE · Autorizador</th>
                <th>Entrada / Saída</th>
                <th>Registrado por</th>
                <th>Situação</th>
              </tr>
            </thead>
            <tbody>
              {acessosFiltrados.length === 0 && (
                <tr>
                  <td colSpan="7" className="vazio">Nenhum registro nesta visão.</td>
                </tr>
              )}
              {acessosFiltrados.map((a) => (
                <tr key={a.id}>
                  <td data-rotulo="Tipo / Placa" className="celula-destaque">
                    <div className="acoes">
                      {a.placa && <span className="placa-badge">{a.placa}</span>}
                      <span className="selo">{ROTULO_CATEGORIA_PATIO[a.categoria] || a.categoria}</span>
                      {a.tipo_operacao && <span className="selo selo-info">{ROTULO_OPERACAO[a.tipo_operacao] || a.tipo_operacao}</span>}
                    </div>
                  </td>
                  <td data-rotulo="Pessoa / Empresa">
                    <div className="duas-linhas">
                      <strong>{a.nome_pessoa}</strong>
                      <small>{a.empresa}</small>
                    </div>
                  </td>
                  <td data-rotulo="Destino / Operação">
                    <div className="duas-linhas">
                      <strong>{a.destino_setor || '—'}</strong>
                      {a.turno_onibus && (
                        <small>
                          {a.turno_onibus} {a.atraso_minutos > 0 ? `· Atraso: ${a.atraso_minutos} min` : '· No horário'}
                        </small>
                      )}
                      {a.observacao && <small className="texto-multilinha">Obs.: {a.observacao}</small>}
                    </div>
                  </td>
                  <td data-rotulo="SAP/SIGE · Autorizador">
                    <div className="duas-linhas">
                      {a.numero_sap_sige ? <strong className="codigo">{a.numero_sap_sige}</strong> : <span>{a.autorizador || '—'}</span>}
                      {a.numero_sap_sige && a.autorizador && <small>Aut.: {a.autorizador}</small>}
                      {a.autorizacao_canal && <small>Autorizado via {ROTULO_CANAL[a.autorizacao_canal] || a.autorizacao_canal}</small>}
                      {a.cracha_provisorio && <small>Crachá provisório: {a.cracha_provisorio}</small>}
                    </div>
                  </td>
                  <td data-rotulo="Horários">
                    <div className="duas-linhas">
                      <span>Ent.: {formatarDataHora(a.entrada_em)}</span>
                      <small>Saída: {a.saida_em ? formatarDataHora(a.saida_em) : 'No pátio'}</small>
                    </div>
                  </td>
                  <td data-rotulo="Registrado por">
                    <span className="quem-registrou">{quemRegistrou(a) || a.portaria_entrada || '—'}</span>
                  </td>
                  <td data-rotulo="Ação">
                    {a.status === 'no_patio' ? (
                      podeOperar ? (
                        <button type="button" className="botao botao-sucesso botao-pequeno" onClick={() => abrirSaida(a)}>
                          Registrar Saída
                        </button>
                      ) : (
                        <span className="selo selo-atencao">No pátio</span>
                      )
                    ) : (
                      <span className="selo selo-ok">Finalizado</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal Entrada no Pátio */}
      <Modal
        aberto={modalPatio}
        titulo="Registrar Acesso ao Pátio / Guarita"
        subtitulo="Videira e Terceiros exigem número SAP / SIGE válido na entrada."
        aoFechar={() => setModalPatio(false)}
      >
        <MensagemStatus tipo="erro">{erroModal}</MensagemStatus>
        <form className="formulario" onSubmit={salvarEntradaPatio}>
          <div className="campos">
            <label className="campo">
              Categoria de Acesso *
              <select value={formPatio.categoria} onChange={(e) => trocarCategoria(e.target.value)}>
                <option value="terceiro_carga">Terceiro / Transportadora (Carga)</option>
                <option value="videira">Transferência Videplast Videira</option>
                <option value="visitante">Visitante / Prestador de Serviço</option>
                <option value="onibus">Controle de Ônibus / Fretado</option>
              </select>
            </label>

            <label className="campo campo-curto">
              Placa {formPatio.categoria !== 'visitante' ? '*' : '(se houver)'}
              <input
                type="text"
                placeholder="Qualquer formato"
                autoCapitalize="characters"
                value={formPatio.placa}
                onChange={(e) => setFormPatio({ ...formPatio, placa: e.target.value.toUpperCase() })}
                required={formPatio.categoria !== 'visitante'}
              />
            </label>

            <label className="campo">
              Data / Hora de Entrada *
              <input
                type="datetime-local"
                value={formPatio.entrada_local}
                onChange={(e) => setFormPatio({ ...formPatio, entrada_local: e.target.value })}
                required
              />
            </label>
          </div>

          <div className="campos">
            <label className="campo">
              {formPatio.categoria === 'onibus' ? 'Motorista / Identificação da Linha *' : 'Nome do Motorista / Visitante *'}
              <input
                type="text"
                value={formPatio.nome_pessoa}
                onChange={(e) => setFormPatio({ ...formPatio, nome_pessoa: e.target.value })}
                required
              />
            </label>
            <label className="campo">
              Empresa / Transportadora *
              <input
                type="text"
                value={formPatio.empresa}
                onChange={(e) => setFormPatio({ ...formPatio, empresa: e.target.value })}
                required
              />
            </label>
          </div>

          {formPatio.categoria !== 'onibus' && (
            <div className="campos">
              <label className="campo">
                Tipo de operação
                <select value={formPatio.tipo_operacao} onChange={(e) => setFormPatio({ ...formPatio, tipo_operacao: e.target.value })}>
                  <option value="">Não informado</option>
                  {TIPOS_OPERACAO.map(([valor, rotulo]) => (
                    <option key={valor} value={valor}>
                      {rotulo}
                    </option>
                  ))}
                </select>
              </label>
              <label className="campo">
                Autorização recebida por
                <select
                  value={formPatio.autorizacao_canal}
                  onChange={(e) => setFormPatio({ ...formPatio, autorizacao_canal: e.target.value })}
                >
                  <option value="">Não informado</option>
                  {CANAIS_AUTORIZACAO.map(([valor, rotulo]) => (
                    <option key={valor} value={valor}>
                      {rotulo}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          {(formPatio.categoria === 'terceiro_carga' || formPatio.categoria === 'videira') && (
            <div className="campos">
              <label className="campo">
                Número SAP / SIGE *
                <input
                  type="text"
                  placeholder="Obrigatório (ex.: SAP 45001928 / SIGE 512)"
                  value={formPatio.numero_sap_sige}
                  onChange={(e) => setFormPatio({ ...formPatio, numero_sap_sige: e.target.value })}
                  required
                />
              </label>
              <label className="campo">
                Setor de Destino (ex.: Extrusão, Expedição) *
                <input
                  type="text"
                  value={formPatio.destino_setor}
                  onChange={(e) => setFormPatio({ ...formPatio, destino_setor: e.target.value })}
                  required
                />
              </label>
            </div>
          )}

          {formPatio.categoria === 'visitante' && (
            <>
              <div className="campos">
                <label className="campo">
                  Documento (CPF / RG)
                  <input
                    type="text"
                    value={formPatio.documento_pessoa}
                    onChange={(e) => setFormPatio({ ...formPatio, documento_pessoa: e.target.value })}
                  />
                </label>
                <label className="campo">
                  Setor Visitado (opcional)
                  <input
                    type="text"
                    value={formPatio.destino_setor}
                    onChange={(e) => setFormPatio({ ...formPatio, destino_setor: e.target.value })}
                  />
                </label>
                <label className="campo">
                  Autorizador Interno *
                  <input
                    type="text"
                    value={formPatio.autorizador}
                    onChange={(e) => setFormPatio({ ...formPatio, autorizador: e.target.value })}
                    required
                  />
                </label>
              </div>
              <div className="campos">
                <label className="campo campo-curto">
                  Crachá Provisório
                  <input
                    type="text"
                    placeholder="Ex.: VIS-04"
                    value={formPatio.cracha_provisorio}
                    onChange={(e) => setFormPatio({ ...formPatio, cracha_provisorio: e.target.value })}
                  />
                </label>
                <label className="marcar">
                  <input
                    type="checkbox"
                    checked={formPatio.aso_integracao_valida}
                    onChange={(e) => setFormPatio({ ...formPatio, aso_integracao_valida: e.target.checked })}
                  />
                  Integração de Segurança / ASO em dia
                </label>
                <label className="marcar">
                  <input
                    type="checkbox"
                    checked={formPatio.lgpd_aceito}
                    onChange={(e) => setFormPatio({ ...formPatio, lgpd_aceito: e.target.checked })}
                  />
                  Termo LGPD / Normas internas aceito *
                </label>
              </div>
            </>
          )}

          {formPatio.categoria === 'onibus' && (
            <div className="campos">
              <label className="campo">
                Turno *
                <select
                  value={formPatio.turno_onibus}
                  onChange={(e) =>
                    setFormPatio({
                      ...formPatio,
                      turno_onibus: e.target.value,
                      horario_previsto: horarioDoTurno(e.target.value) || formPatio.horario_previsto,
                    })
                  }
                >
                  {TURNOS_ONIBUS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
              <label className="campo campo-curto">
                Horário Previsto
                <input
                  type="time"
                  value={formPatio.horario_previsto}
                  onChange={(e) => setFormPatio({ ...formPatio, horario_previsto: e.target.value })}
                />
                <small>Calcula atraso automaticamente</small>
              </label>
              <label className="campo">
                Rota *
                <input
                  type="text"
                  value={formPatio.destino_setor}
                  onChange={(e) => setFormPatio({ ...formPatio, destino_setor: e.target.value })}
                  required
                />
              </label>
            </div>
          )}

          <label className="campo">
            Centro de Custo Vinculado (opcional)
            <select value={formPatio.centro_custo} onChange={(e) => setFormPatio({ ...formPatio, centro_custo: e.target.value })}>
              <option value="">Sem vínculo específico</option>
              {centrosCusto.map((cc) => (
                <option key={cc.codigo} value={cc.codigo}>
                  {cc.codigo} — {cc.nome}
                </option>
              ))}
            </select>
          </label>

          <label className="campo">
            Observação
            <textarea
              placeholder="Ex.: veio buscar paletes; aguardando liberação da expedição..."
              value={formPatio.observacao}
              onChange={(e) => setFormPatio({ ...formPatio, observacao: e.target.value })}
            />
          </label>

          <div className="acoes-rodape">
            <button type="button" className="botao botao-discreto" onClick={() => setModalPatio(false)}>
              Cancelar
            </button>
            <button type="submit" className="botao botao-primario" disabled={salvando}>
              {salvando ? 'Gravando...' : 'Registrar Entrada'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Saída do Pátio */}
      <Modal
        aberto={Boolean(itemSaida)}
        titulo="Registrar saída do pátio"
        subtitulo={
          itemSaida
            ? `${itemSaida.placa ? `${itemSaida.placa} · ` : ''}${itemSaida.nome_pessoa} · entrou em ${formatarDataHora(itemSaida.entrada_em)}`
            : ''
        }
        aoFechar={() => setItemSaida(null)}
      >
        <MensagemStatus tipo="erro">{erroModal}</MensagemStatus>
        <form className="formulario" onSubmit={registrarSaida}>
          <label className="campo">
            Data / Hora da saída *
            <input
              type="datetime-local"
              value={formSaida.saida_local}
              onChange={(e) => setFormSaida({ ...formSaida, saida_local: e.target.value })}
              required
            />
          </label>
          <label className="campo">
            Observação
            <textarea value={formSaida.observacao} onChange={(e) => setFormSaida({ ...formSaida, observacao: e.target.value })} />
          </label>
          <div className="acoes-rodape">
            <button type="button" className="botao botao-discreto" onClick={() => setItemSaida(null)}>
              Cancelar
            </button>
            <button type="submit" className="botao botao-sucesso" disabled={salvando}>
              {salvando ? 'Gravando...' : 'Confirmar saída'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Canhoto Avulso */}
      <Modal
        aberto={modalCanhoto}
        titulo="Lançar Canhoto de NF (avulso)"
        subtitulo="Bipe a chave de 44 dígitos de cada NF-e no leitor USB ou digite os números separados por / ou vírgula."
        aoFechar={() => setModalCanhoto(false)}
      >
        <MensagemStatus tipo="erro">{erroModal}</MensagemStatus>
        {pendenteCorrespondente && (
          <div className="mensagem mensagem-alerta">
            A NF {pendenteCorrespondente.nf} já está pendente no canhoto de{' '}
            <strong>{pendenteCorrespondente.canhoto.motorista_nome || 'motorista não informado'}</strong>
            {pendenteCorrespondente.canhoto.viagem_id ? ` (viagem #${pendenteCorrespondente.canhoto.viagem_id})` : ''}. Se o canhoto
            voltou, dê baixa nele em vez de lançar outro.
            {podeOperar && (
              <div style={{ marginTop: '.5rem' }}>
                <button
                  type="button"
                  className="botao botao-sucesso botao-pequeno"
                  onClick={() => abrirBaixa(pendenteCorrespondente.canhoto, pendenteCorrespondente.nf)}
                >
                  Dar baixa no canhoto pendente
                </button>
              </div>
            )}
          </div>
        )}
        <form className="formulario" onSubmit={salvarCanhoto}>
          <label className="campo">
            Números das NFs *
            <input
              type="text"
              inputMode="text"
              placeholder="Ex.: 1234 / 1235 — ou bipe a chave da NF-e e tecle Enter"
              value={formCanhoto.numeros_texto}
              onChange={(e) => setFormCanhoto({ ...formCanhoto, numeros_texto: e.target.value })}
              onKeyDown={organizarNfs}
              autoFocus
            />
            <small>Separe por / ou vírgula. Bipar a chave de 44 dígitos adiciona a NF.</small>
          </label>
          {nfsCanhoto.length > 0 && (
            <div className="etiquetas">
              {nfsCanhoto.map((n) => (
                <span key={n} className="etiqueta">
                  NF {n}
                  <button type="button" aria-label={`Tirar NF ${n}`} onClick={() => removerNf(n)}>
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="campos">
            <label className="campo">
              Documento / Romaneio {nfsCanhoto.length ? '(opcional)' : '*'}
              <input
                type="text"
                placeholder="Se não houver NF"
                value={formCanhoto.documento}
                onChange={(e) => setFormCanhoto({ ...formCanhoto, documento: e.target.value })}
              />
            </label>
            <label className="campo">
              Motorista Responsável *
              <input
                type="text"
                value={formCanhoto.motorista_nome}
                onChange={(e) => setFormCanhoto({ ...formCanhoto, motorista_nome: e.target.value })}
                required
              />
            </label>
            <label className="campo campo-curto">
              Placa
              <input
                type="text"
                placeholder="Qualquer formato"
                value={formCanhoto.placa}
                onChange={(e) => setFormCanhoto({ ...formCanhoto, placa: e.target.value.toUpperCase() })}
              />
            </label>
          </div>
          <div className="campos">
            <label className="campo">
              Cliente
              <input
                type="text"
                value={formCanhoto.cliente}
                onChange={(e) => setFormCanhoto({ ...formCanhoto, cliente: e.target.value })}
              />
            </label>
            {nfsCanhoto.length === 0 && (
              <>
                <label className="campo campo-curto">
                  Total Canhotos *
                  <input
                    type="number"
                    min="1"
                    value={formCanhoto.qtd_total}
                    onChange={(e) => setFormCanhoto({ ...formCanhoto, qtd_total: e.target.value })}
                    required
                  />
                </label>
                <label className="campo campo-curto">
                  Já Entregues
                  <input
                    type="number"
                    min="0"
                    value={formCanhoto.qtd_entregue}
                    onChange={(e) => setFormCanhoto({ ...formCanhoto, qtd_entregue: e.target.value })}
                  />
                </label>
              </>
            )}
          </div>
          <label className="campo">
            Observação
            <textarea value={formCanhoto.observacao} onChange={(e) => setFormCanhoto({ ...formCanhoto, observacao: e.target.value })} />
          </label>
          <div className="acoes-rodape">
            <button type="button" className="botao botao-discreto" onClick={() => setModalCanhoto(false)}>
              Cancelar
            </button>
            <button type="submit" className="botao botao-primario" disabled={salvando}>
              {salvando ? 'Gravando...' : `Salvar canhoto${nfsCanhoto.length > 1 ? ` (${nfsCanhoto.length} NFs)` : ''}`}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Baixa de Canhoto */}
      <Modal
        aberto={Boolean(canhotoBaixa)}
        titulo="Dar baixa em canhoto de NF"
        subtitulo={
          canhotoBaixa
            ? `${canhotoBaixa.motorista_nome || 'Motorista não informado'}${canhotoBaixa.placa ? ` · ${canhotoBaixa.placa}` : ''}${canhotoBaixa.viagem_id ? ` · Viagem #${canhotoBaixa.viagem_id}` : ''}`
            : ''
        }
        aoFechar={() => setCanhotoBaixa(null)}
      >
        <MensagemStatus tipo="erro">{erroModal}</MensagemStatus>
        {canhotoBaixa && (
          <form className="formulario" onSubmit={salvarBaixa}>
            {faltaBaixa.length > 0 ? (
              <>
                <label className="campo">
                  Bipar canhoto (opcional)
                  <input
                    type="text"
                    placeholder="Bipe a chave ou digite a NF e tecle Enter para marcar"
                    value={formBaixa.bip}
                    onChange={(e) => setFormBaixa({ ...formBaixa, bip: e.target.value })}
                    onKeyDown={biparNaBaixa}
                    autoFocus
                  />
                </label>
                <div className="duas-linhas">
                  <div className="acoes" style={{ justifyContent: 'space-between' }}>
                    <strong>Marque as NFs cujo canhoto voltou ({formBaixa.marcadas.length} de {faltaBaixa.length})</strong>
                    <button
                      type="button"
                      className="botao botao-discreto botao-pequeno"
                      onClick={() =>
                        setFormBaixa({
                          ...formBaixa,
                          marcadas: formBaixa.marcadas.length === faltaBaixa.length ? [] : [...faltaBaixa],
                        })
                      }
                    >
                      {formBaixa.marcadas.length === faltaBaixa.length ? 'Desmarcar todas' : 'Marcar todas'}
                    </button>
                  </div>
                </div>
                <div className="caixas-nf">
                  {faltaBaixa.map((nf) => {
                    const marcada = formBaixa.marcadas.includes(nf)
                    return (
                      <label key={nf} className={`caixa-nf${marcada ? ' caixa-nf-marcada' : ''}`}>
                        <input type="checkbox" checked={marcada} onChange={() => alternarNf(nf)} />
                        NF {nf}
                      </label>
                    )
                  })}
                </div>
              </>
            ) : (
              <label className="campo campo-curto">
                Quantos canhotos voltaram agora? *
                <input
                  type="number"
                  min="1"
                  max={restanteBaixa || undefined}
                  value={formBaixa.qtd}
                  onChange={(e) => setFormBaixa({ ...formBaixa, qtd: e.target.value })}
                  required
                  autoFocus
                />
                <small>
                  Já voltaram {canhotoBaixa.qtd_entregue ?? 0} de {canhotoBaixa.qtd_total ?? '?'}
                  {restanteBaixa ? ` (faltam ${restanteBaixa})` : ''}
                </small>
              </label>
            )}
            <label className="campo">
              Data / Hora do recebimento *
              <input
                type="datetime-local"
                value={formBaixa.recebido_local}
                onChange={(e) => setFormBaixa({ ...formBaixa, recebido_local: e.target.value })}
                required
              />
            </label>
            <label className="campo">
              Observação
              <textarea
                placeholder="Ex.: canhoto da NF 1235 veio rasgado; cliente não assinou..."
                value={formBaixa.observacao}
                onChange={(e) => setFormBaixa({ ...formBaixa, observacao: e.target.value })}
              />
            </label>
            <div className="acoes-rodape">
              <button type="button" className="botao botao-discreto" onClick={() => setCanhotoBaixa(null)}>
                Cancelar
              </button>
              <button type="submit" className="botao botao-sucesso" disabled={salvando}>
                {salvando ? 'Gravando...' : 'Confirmar baixa'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </section>
  )
}
