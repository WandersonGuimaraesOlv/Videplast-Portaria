import { useEffect, useMemo, useState } from 'react'
import { chamarApi, enviarJson } from '../../shared/lib/api.js'
import {
  ROTULO_TIPO_PESSOA,
  agoraParaInputLocal,
  formatarDataHora,
  formatarMoeda,
  inputLocalParaIso,
} from '../../shared/lib/formatadores.js'
import { comRegistradoPor } from '../../shared/lib/turno.js'
import MensagemStatus from '../../shared/components/MensagemStatus.jsx'
import Modal from '../../shared/components/Modal.jsx'

const CANAIS_AUTORIZACAO = [
  ['whatsapp', 'WhatsApp'],
  ['email', 'E-mail'],
  ['pessoalmente', 'Pessoalmente'],
  ['telefone', 'Telefone'],
  ['outro', 'Outro'],
]
const ROTULO_CANAL = Object.fromEntries(CANAIS_AUTORIZACAO)

const MOTIVOS = [
  ['bloqueio_horario', 'Bloqueio de horário'],
  ['pagando_horas', 'Pagando horas'],
  ['sem_cracha', 'Sem crachá'],
  ['esqueceu_cracha', 'Esqueceu o crachá'],
  ['curso_treinamento', 'Curso / treinamento'],
  ['outro', 'Outro'],
]
const ROTULO_MOTIVO = Object.fromEntries(MOTIVOS)
const MOTIVOS_SEM_CRACHA = ['sem_cracha', 'esqueceu_cracha']

const SUGESTOES_VESTIMENTA = ['Conjunto', 'Camisa', 'Calça', 'Blusa', 'Gorro', 'Jaleco', 'Calçado']
const MAX_PASSAGEIROS = 6

// Sentido sugerido para cada rotina (o operador pode trocar).
const SENTIDO_PADRAO = { fora_horario: 'entrada', vestiario: 'entrada', uniforme: 'saida', taxi: 'saida' }

function quemRegistrou(item) {
  if (!item || !item.registrado_por_nome) return ''
  const f = String(item.registrado_por_funcao || '')
  return f ? `${item.registrado_por_nome} (${f.charAt(0).toUpperCase()}${f.slice(1)})` : item.registrado_por_nome
}

function listaPassageiros(r) {
  let lista = r.passageiros
  if (typeof lista === 'string') {
    try {
      lista = JSON.parse(lista)
    } catch {
      lista = []
    }
  }
  return Array.isArray(lista) ? lista : []
}

const passageiroVazio = (cracha = '') => ({ cracha, nome: '', setor: '', centro_custo: '' })

function formularioVazio(tipo = 'fora_horario', cracha = '') {
  return {
    tipo,
    sentido: SENTIDO_PADRAO[tipo] || '',
    cracha: tipo === 'taxi' ? '' : cracha,
    nome_colaborador: '',
    setor: '',
    centro_custo: '',
    autorizador: '',
    autorizacao_canal: '',
    autorizacao_confirmada: '', // 'sim' | 'nao' | '' (não perguntado)
    cracha_provisorio: '',
    dupla_batida_confirmada: false,
    motivo_categoria: '',
    motivo: '',
    tipo_vestimenta: '',
    taxi_empresa_placa: '',
    taxi_origem: 'VIDEPLAST RIO VERDE',
    taxi_destino: '',
    taxi_valor: '',
    passageiros: [passageiroVazio(tipo === 'taxi' ? cracha : '')],
    entrada_local: agoraParaInputLocal(),
    observacao: '',
  }
}

export default function Pessoas({ usuario, centrosCusto, versao, onMudou, tipoInicial = '', abrirModalInicial = false, crachaInicial = '', aoConsumirAtalho }) {
  const [filtroTipo, setFiltroTipo] = useState('todos')
  const [registros, setRegistros] = useState([])
  const [erro, setErro] = useState('')
  const [sucesso, setSucesso] = useState('')
  const [busca, setBusca] = useState('')

  const [modalAberto, setModalAberto] = useState(false)
  const [erroModal, setErroModal] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [form, setForm] = useState(() => formularioVazio())
  const [crachasNaoEncontrados, setCrachasNaoEncontrados] = useState({})
  const [salvarNovoColaborador, setSalvarNovoColaborador] = useState(true)

  // Baixa com hora informada
  const [itemBaixa, setItemBaixa] = useState(null)
  const [formBaixa, setFormBaixa] = useState({ baixa_local: '', observacao: '' })
  const [erroBaixa, setErroBaixa] = useState('')

  const podeOperar = Boolean(usuario.gestor || usuario.operador)
  const crachaOpcional = MOTIVOS_SEM_CRACHA.includes(form.motivo_categoria)

  useEffect(() => {
    chamarApi('/colaboradores').then((r) => {
      if (r.sucesso) {
        setRegistros(r.registros || [])
        setErro('')
      } else setErro(r.erro)
    })
  }, [versao])

  useEffect(() => {
    if (tipoInicial) setFiltroTipo(tipoInicial)
    if (abrirModalInicial && podeOperar) {
      abrirNovo(tipoInicial && tipoInicial !== 'todos' ? tipoInicial : 'fora_horario', crachaInicial)
      if (aoConsumirAtalho) aoConsumirAtalho()
    }
  }, [tipoInicial, abrirModalInicial, crachaInicial, podeOperar])

  async function consultarCracha(valorCracha) {
    const limpo = String(valorCracha || '').trim()
    if (!limpo) return null
    const r = await chamarApi(`/pessoas/cracha/${encodeURIComponent(limpo)}`)
    const pessoa = r.sucesso && r.pessoa ? r.pessoa : null
    setCrachasNaoEncontrados((ant) => ({ ...ant, [limpo]: !pessoa }))
    return pessoa
  }

  async function buscarCrachaAutomatico(valorCracha) {
    const pessoa = await consultarCracha(valorCracha)
    if (!pessoa) return
    setForm((ant) => ({
      ...ant,
      nome_colaborador: pessoa.nome || ant.nome_colaborador,
      setor: pessoa.setor || ant.setor,
      centro_custo: pessoa.centro_custo_sugerido || ant.centro_custo,
    }))
  }

  async function buscarCrachaPassageiro(indice, valorCracha) {
    const pessoa = await consultarCracha(valorCracha)
    if (!pessoa) return
    setForm((ant) => ({
      ...ant,
      passageiros: ant.passageiros.map((p, i) =>
        i === indice
          ? {
              ...p,
              nome: pessoa.nome || p.nome,
              setor: pessoa.setor || p.setor,
              centro_custo: pessoa.centro_custo_sugerido || p.centro_custo,
            }
          : p
      ),
    }))
  }

  function abrirNovo(tipoPadrao = 'fora_horario', crachaPre = '') {
    setErroModal('')
    setCrachasNaoEncontrados({})
    setSalvarNovoColaborador(true)
    setForm(formularioVazio(tipoPadrao, crachaPre))
    setModalAberto(true)
    if (crachaPre) {
      if (tipoPadrao === 'taxi') buscarCrachaPassageiro(0, crachaPre)
      else buscarCrachaAutomatico(crachaPre)
    }
  }

  function trocarTipo(tipo) {
    setForm((ant) => {
      const novo = { ...ant, tipo, sentido: SENTIDO_PADRAO[tipo] || ant.sentido }
      // Ao virar táxi, o colaborador já digitado vira o 1º passageiro (e volta ao sair do táxi).
      if (tipo === 'taxi' && ant.tipo !== 'taxi') {
        const primeiro = ant.passageiros[0] || passageiroVazio()
        if (!primeiro.cracha && !primeiro.nome && (ant.cracha || ant.nome_colaborador)) {
          novo.passageiros = [
            { cracha: ant.cracha, nome: ant.nome_colaborador, setor: ant.setor, centro_custo: ant.centro_custo },
            ...ant.passageiros.slice(1),
          ]
        }
      }
      if (tipo !== 'taxi' && ant.tipo === 'taxi' && !ant.cracha && !ant.nome_colaborador) {
        const p = ant.passageiros[0] || passageiroVazio()
        novo.cracha = p.cracha
        novo.nome_colaborador = p.nome
        novo.setor = p.setor
        novo.centro_custo = p.centro_custo
      }
      return novo
    })
  }

  function aoEscolherCentroCusto(codigo) {
    const item = centrosCusto.find((c) => c.codigo === codigo)
    setForm((ant) => ({
      ...ant,
      centro_custo: codigo,
      setor: item && !ant.setor ? item.nome : ant.setor,
    }))
  }

  function alterarPassageiro(indice, campo, valor) {
    setForm((ant) => ({
      ...ant,
      passageiros: ant.passageiros.map((p, i) => {
        if (i !== indice) return p
        if (campo === 'centro_custo') {
          const item = centrosCusto.find((c) => c.codigo === valor)
          return { ...p, centro_custo: valor, setor: item && !p.setor ? item.nome : p.setor }
        }
        return { ...p, [campo]: valor }
      }),
    }))
  }

  function adicionarPassageiro() {
    setForm((ant) =>
      ant.passageiros.length >= MAX_PASSAGEIROS ? ant : { ...ant, passageiros: [...ant.passageiros, passageiroVazio()] }
    )
  }

  function removerPassageiro(indice) {
    setForm((ant) => ({
      ...ant,
      passageiros: ant.passageiros.length <= 1 ? ant.passageiros : ant.passageiros.filter((_, i) => i !== indice),
    }))
  }

  async function salvar(e) {
    e.preventDefault()
    setErroModal('')

    if (form.motivo_categoria === 'outro' && !form.motivo.trim()) {
      setErroModal('Descreva o motivo quando escolher "Outro".')
      return
    }
    if (form.tipo === 'vestiario' && !form.motivo_categoria && !form.motivo.trim()) {
      setErroModal('Informe o motivo do acesso ao vestiário.')
      return
    }

    const { entrada_local, autorizacao_confirmada, passageiros: passageirosForm, taxi_valor, ...resto } = form
    const corpo = {
      ...resto,
      autorizacao_confirmada: autorizacao_confirmada === 'sim' ? true : autorizacao_confirmada === 'nao' ? false : null,
      entrada_em: inputLocalParaIso(entrada_local),
    }

    if (form.tipo === 'taxi') {
      const passageiros = passageirosForm
        .map((p) => ({
          cracha: p.cracha.trim(),
          nome: p.nome.trim(),
          setor: p.setor.trim(),
          centro_custo: p.centro_custo,
        }))
        .filter((p) => p.cracha || p.nome)
      if (passageiros.length === 0) {
        setErroModal('Informe pelo menos 1 passageiro.')
        return
      }
      if (passageiros.length > MAX_PASSAGEIROS) {
        setErroModal(`No máximo ${MAX_PASSAGEIROS} passageiros por corrida.`)
        return
      }
      const semNome = passageiros.findIndex((p) => !p.nome)
      if (semNome >= 0) {
        setErroModal(`Informe o nome do passageiro ${semNome + 1}.`)
        return
      }
      if (!crachaOpcional) {
        const semCracha = passageiros.findIndex((p) => !p.cracha)
        if (semCracha >= 0) {
          setErroModal(`Informe o crachá do passageiro ${semCracha + 1} (ou escolha o motivo "Sem crachá").`)
          return
        }
      }
      const semCc = passageiros.findIndex((p) => !p.centro_custo)
      if (semCc >= 0) {
        setErroModal(`Escolha o centro de custo do passageiro ${semCc + 1} (é o que vai para o rateio).`)
        return
      }
      const primeiro = passageiros[0]
      corpo.passageiros = passageiros
      corpo.cracha = primeiro.cracha
      corpo.nome_colaborador = primeiro.nome
      corpo.setor = primeiro.setor
      corpo.centro_custo = primeiro.centro_custo
      const valorTexto = String(taxi_valor ?? '').trim().replace(',', '.')
      corpo.taxi_valor = valorTexto === '' ? null : Number(valorTexto)
      if (corpo.taxi_valor !== null && (!Number.isFinite(corpo.taxi_valor) || corpo.taxi_valor < 0)) {
        setErroModal('Valor da corrida inválido. Deixe em branco se não souber.')
        return
      }
    } else if (!crachaOpcional && !String(form.cracha).trim()) {
      setErroModal('Informe ou bipe o crachá (ou escolha o motivo "Sem crachá" / "Esqueceu o crachá").')
      return
    }

    setSalvando(true)
    const r = await enviarJson('/colaboradores', 'POST', comRegistradoPor(corpo))
    if (r.sucesso && salvarNovoColaborador && podeOperar) {
      const candidatos =
        form.tipo === 'taxi' && Array.isArray(corpo.passageiros)
          ? corpo.passageiros
          : [{ cracha: corpo.cracha, nome: corpo.nome_colaborador, setor: corpo.setor, centro_custo: corpo.centro_custo }]
      for (const c of candidatos) {
        const cr = String(c.cracha || '').trim()
        if (cr && c.nome && crachasNaoEncontrados[cr]) {
          await enviarJson('/cadastro-colaboradores', 'POST', {
            cracha: cr,
            nome: c.nome,
            setor: c.setor || '',
            centro_custo: c.centro_custo || '',
          })
        }
      }
    }
    setSalvando(false)
    if (!r.sucesso) {
      setErroModal(r.erro)
      return
    }
    setModalAberto(false)
    const reg = r.registro || {}
    setSucesso(`${ROTULO_TIPO_PESSOA[reg.tipo || form.tipo]} registrado para ${reg.nome_colaborador || corpo.nome_colaborador}.`)
    onMudou()
  }

  function abrirBaixa(item) {
    setErroBaixa('')
    setFormBaixa({ baixa_local: agoraParaInputLocal(), observacao: '' })
    setItemBaixa(item)
  }

  async function concluirBaixa(e) {
    e.preventDefault()
    if (!itemBaixa) return
    const baixaIso = inputLocalParaIso(formBaixa.baixa_local)
    if (!baixaIso) {
      setErroBaixa('Informe a data e a hora.')
      return
    }
    if (itemBaixa.entrada_em && new Date(baixaIso).getTime() < new Date(itemBaixa.entrada_em).getTime()) {
      setErroBaixa('O horário da baixa não pode ser anterior ao registro.')
      return
    }
    setSalvando(true)
    setErroBaixa('')
    const r = await enviarJson(
      `/colaboradores/${itemBaixa.id}/baixa`,
      'POST',
      comRegistradoPor({ saida_baixa_em: baixaIso, observacao: formBaixa.observacao })
    )
    setSalvando(false)
    if (!r.sucesso) {
      setErroBaixa(r.erro)
      return
    }
    setSucesso(`Baixa/devolução confirmada para ${itemBaixa.nome_colaborador}.`)
    setItemBaixa(null)
    onMudou()
  }

  const filtrados = useMemo(() => {
    const termo = busca.trim().toUpperCase()
    return registros.filter((r) => {
      if (filtroTipo !== 'todos' && r.tipo !== filtroTipo) return false
      if (!termo) return true
      const passageiros = listaPassageiros(r)
        .map((p) => `${p.cracha} ${p.nome} ${p.setor} ${p.centro_custo}`)
        .join(' ')
      return `${r.cracha} ${r.nome_colaborador} ${r.setor} ${r.centro_custo} ${r.autorizador} ${r.cracha_provisorio} ${passageiros} ${r.registrado_por_nome || ''}`
        .toUpperCase()
        .includes(termo)
    })
  }, [registros, filtroTipo, busca])

  function textoAutorizacao(r) {
    const partes = []
    if (r.autorizador) partes.push(`Aut.: ${r.autorizador}`)
    if (r.autorizacao_canal) partes.push(`via ${ROTULO_CANAL[r.autorizacao_canal] || r.autorizacao_canal}`)
    if (r.autorizacao_confirmada === true) partes.push('confirmada')
    else if (r.autorizacao_confirmada === false) partes.push('não confirmada')
    return partes.join(' · ')
  }

  function textoMotivo(r) {
    const cat = r.motivo_categoria ? ROTULO_MOTIVO[r.motivo_categoria] || r.motivo_categoria : ''
    if (cat && r.motivo) return `${cat}: ${r.motivo}`
    return cat || r.motivo || ''
  }

  function textoValorTaxi(r) {
    if (r.taxi_valor === null || r.taxi_valor === undefined || r.taxi_valor === '') return 'valor não informado'
    return formatarMoeda(r.taxi_valor)
  }

  return (
    <section className="cartao">
      <div className="cabecalho-cartao">
        <div>
          <h2>Colaboradores, Exceções de RH e Corridas de Táxi</h2>
          <p className="explicacao">
            Substitui Funcionários fora de horário (crachá provisório + dupla batida), Vestiário, Saindo de Uniforme e Táxi (com Centro de Custo 1005...).
          </p>
        </div>
        {podeOperar && (
          <button
            type="button"
            className="botao botao-primario"
            onClick={() => abrirNovo(filtroTipo !== 'todos' ? filtroTipo : 'fora_horario')}
          >
            + Novo Registro
          </button>
        )}
      </div>

      <MensagemStatus tipo="erro">{erro}</MensagemStatus>
      <MensagemStatus tipo="sucesso">{sucesso}</MensagemStatus>

      <div className="resumos">
        <button
          type="button"
          className={`resumo-chip${filtroTipo === 'todos' ? ' resumo-chip-ativo' : ''}`}
          onClick={() => setFiltroTipo('todos')}
        >
          <strong>{registros.length}</strong>
          <span>Todos os registros</span>
        </button>
        <button
          type="button"
          className={`resumo-chip${filtroTipo === 'fora_horario' ? ' resumo-chip-ativo' : ''}`}
          onClick={() => setFiltroTipo('fora_horario')}
        >
          <strong>{registros.filter((r) => r.tipo === 'fora_horario').length}</strong>
          <span>Fora de Horário / Provisório</span>
        </button>
        <button
          type="button"
          className={`resumo-chip${filtroTipo === 'vestiario' ? ' resumo-chip-ativo' : ''}`}
          onClick={() => setFiltroTipo('vestiario')}
        >
          <strong>{registros.filter((r) => r.tipo === 'vestiario').length}</strong>
          <span>Controle de Vestiário</span>
        </button>
        <button
          type="button"
          className={`resumo-chip${filtroTipo === 'uniforme' ? ' resumo-chip-ativo' : ''}`}
          onClick={() => setFiltroTipo('uniforme')}
        >
          <strong>{registros.filter((r) => r.tipo === 'uniforme').length}</strong>
          <span>Saída de Uniforme</span>
        </button>
        <button
          type="button"
          className={`resumo-chip${filtroTipo === 'taxi' ? ' resumo-chip-ativo' : ''}`}
          onClick={() => setFiltroTipo('taxi')}
        >
          <strong>{registros.filter((r) => r.tipo === 'taxi').length}</strong>
          <span>Corridas de Táxi (Rateio CC)</span>
        </button>
      </div>

      <div className="filtros">
        <label className="campo campo-busca">
          Buscar por crachá, nome, passageiro, setor, centro de custo ou crachá provisório
          <input type="search" placeholder="Ex.: 16348, Extrusão, 1005PEXT03..." value={busca} onChange={(e) => setBusca(e.target.value)} />
        </label>
      </div>

      <div className="tabela-rolagem">
        <table className="tabela-itens">
          <thead>
            <tr>
              <th>Rotina</th>
              <th>Colaborador (Crachá)</th>
              <th>Setor / Centro de Custo</th>
              <th>Detalhes da Rotina</th>
              <th>Horário</th>
              <th>Registrado por</th>
              <th>Situação</th>
            </tr>
          </thead>
          <tbody>
            {filtrados.length === 0 && (
              <tr>
                <td colSpan="7" className="vazio">Nenhum registro encontrado.</td>
              </tr>
            )}
            {filtrados.map((r) => {
              const passageiros = listaPassageiros(r)
              const motivo = textoMotivo(r)
              const autorizacao = textoAutorizacao(r)
              return (
                <tr key={r.id}>
                  <td data-rotulo="Rotina" className="celula-destaque">
                    <div className="acoes">
                      <span className="selo selo-info">{ROTULO_TIPO_PESSOA[r.tipo] || r.tipo}</span>
                      {r.sentido === 'entrada' && <span className="selo selo-ok">Entrada</span>}
                      {r.sentido === 'saida' && <span className="selo selo-atencao">Saída</span>}
                    </div>
                  </td>
                  <td data-rotulo="Colaborador">
                    {r.tipo === 'taxi' && passageiros.length > 0 ? (
                      <div className="duas-linhas">
                        <strong>
                          {passageiros.length} passageiro{passageiros.length > 1 ? 's' : ''}
                        </strong>
                        {passageiros.map((p, i) => (
                          <small key={i}>
                            {i + 1}. {p.nome || '—'}
                            {p.cracha ? ` (${p.cracha})` : ''}
                          </small>
                        ))}
                      </div>
                    ) : (
                      <div className="duas-linhas">
                        <strong>{r.nome_colaborador}</strong>
                        <small className="codigo">Crachá: {r.cracha || 'sem crachá'}</small>
                      </div>
                    )}
                  </td>
                  <td data-rotulo="Setor / CC">
                    {r.tipo === 'taxi' && passageiros.length > 1 ? (
                      <div className="duas-linhas">
                        {passageiros.map((p, i) => (
                          <small key={i}>
                            {i + 1}. {p.setor || '—'}
                            {p.centro_custo ? ` · ${p.centro_custo}` : ''}
                          </small>
                        ))}
                      </div>
                    ) : (
                      <div className="duas-linhas">
                        <span>{r.setor || '—'}</span>
                        {r.centro_custo && <small className="codigo">{r.centro_custo}</small>}
                      </div>
                    )}
                  </td>
                  <td data-rotulo="Detalhes">
                    <div className="duas-linhas">
                      {r.tipo === 'fora_horario' && (
                        <span>
                          {r.cracha_provisorio ? `Provisório ${r.cracha_provisorio}` : 'Sem provisório'}
                          {r.dupla_batida_confirmada ? ' · Dupla batida OK' : ''}
                        </span>
                      )}
                      {r.tipo === 'vestiario' && <span>Acesso ao vestiário</span>}
                      {r.tipo === 'uniforme' && <span>{r.tipo_vestimenta}</span>}
                      {r.tipo === 'taxi' && (
                        <span>
                          {r.taxi_origem} → {r.taxi_destino} ({textoValorTaxi(r)})
                          {r.taxi_empresa_placa ? ` · ${r.taxi_empresa_placa}` : ''}
                        </span>
                      )}
                      {motivo && <small>Motivo: {motivo}</small>}
                      {autorizacao && <small>{autorizacao}</small>}
                      {r.observacao && <small className="texto-multilinha">Obs.: {r.observacao}</small>}
                    </div>
                  </td>
                  <td data-rotulo="Horário">
                    <div className="duas-linhas">
                      <span>{formatarDataHora(r.entrada_em)}</span>
                      {r.saida_baixa_em && r.saida_baixa_em !== r.entrada_em && (
                        <small>Baixa: {formatarDataHora(r.saida_baixa_em)}</small>
                      )}
                    </div>
                  </td>
                  <td data-rotulo="Registrado por">
                    <span className="quem-registrou">{quemRegistrou(r) || r.portaria || '—'}</span>
                  </td>
                  <td data-rotulo="Situação">
                    {r.status === 'aberto' ? (
                      podeOperar ? (
                        <button type="button" className="botao botao-sucesso botao-pequeno" onClick={() => abrirBaixa(r)}>
                          {r.tipo === 'fora_horario' ? 'Devolver Provisório' : 'Registrar Saída'}
                        </button>
                      ) : (
                        <span className="selo selo-atencao">Em aberto</span>
                      )
                    ) : (
                      <span className="selo selo-ok">Concluído</span>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <Modal
        aberto={modalAberto}
        titulo="Novo Registro — Colaboradores & Táxi"
        subtitulo="Bipe o crachá do colaborador para buscar nome, setor e centro de custo automaticamente."
        aoFechar={() => setModalAberto(false)}
      >
        <MensagemStatus tipo="erro">{erroModal}</MensagemStatus>
        <form className="formulario" onSubmit={salvar}>
          <div className="campos">
            <label className="campo">
              Tipo de Controle *
              <select value={form.tipo} onChange={(e) => trocarTipo(e.target.value)}>
                <option value="fora_horario">Funcionário Fora de Horário / Crachá Provisório</option>
                <option value="vestiario">Acesso ao Vestiário (Fora de Horário)</option>
                <option value="uniforme">Funcionário Saindo de Uniforme</option>
                <option value="taxi">Corrida de Táxi Autorizada (Rateio por CC)</option>
              </select>
            </label>
            <label className="campo campo-curto">
              Sentido *
              <select value={form.sentido} onChange={(e) => setForm({ ...form, sentido: e.target.value })} required>
                <option value="">Selecione</option>
                <option value="entrada">Entrada</option>
                <option value="saida">Saída</option>
              </select>
            </label>
            <label className="campo">
              Data / Hora *
              <input
                type="datetime-local"
                value={form.entrada_local}
                onChange={(e) => setForm({ ...form, entrada_local: e.target.value })}
                required
              />
            </label>
          </div>

          <div className="campos">
            <label className="campo">
              Motivo
              <select value={form.motivo_categoria} onChange={(e) => setForm({ ...form, motivo_categoria: e.target.value })}>
                <option value="">Não informado</option>
                {MOTIVOS.map(([valor, rotulo]) => (
                  <option key={valor} value={valor}>
                    {rotulo}
                  </option>
                ))}
              </select>
            </label>
            <label className="campo campo-largo">
              Detalhe do motivo {form.motivo_categoria === 'outro' ? '*' : ''}
              <input
                type="text"
                placeholder={form.tipo === 'vestiario' ? 'Ex.: Retirar pertence esquecido no armário' : 'Ex.: Hora extra autorizada pelo líder'}
                value={form.motivo}
                onChange={(e) => setForm({ ...form, motivo: e.target.value })}
                required={form.motivo_categoria === 'outro'}
              />
            </label>
          </div>

          {form.tipo !== 'taxi' && (
            <div className="campos">
              <label className="campo campo-curto">
                Crachá {crachaOpcional ? '(opcional)' : '*'}
                <input
                  type="text"
                  placeholder="Bipe ou digite..."
                  value={form.cracha}
                  onChange={(e) => setForm({ ...form, cracha: e.target.value })}
                  onBlur={(e) => buscarCrachaAutomatico(e.target.value)}
                  required={!crachaOpcional}
                  autoFocus
                />
              </label>
              <label className="campo">
                Nome do Colaborador *
                <input
                  type="text"
                  value={form.nome_colaborador}
                  onChange={(e) => setForm({ ...form, nome_colaborador: e.target.value })}
                  required
                />
              </label>
              <label className="campo">
                Centro de Custo (recomendado)
                <select value={form.centro_custo} onChange={(e) => aoEscolherCentroCusto(e.target.value)}>
                  <option value="">Selecione o CC</option>
                  {centrosCusto.map((cc) => (
                    <option key={cc.codigo} value={cc.codigo}>
                      {cc.codigo} — {cc.nome}
                    </option>
                  ))}
                </select>
              </label>
              <label className="campo">
                Setor *
                <input type="text" value={form.setor} onChange={(e) => setForm({ ...form, setor: e.target.value })} required />
              </label>
            </div>
          )}

          {podeOperar &&
            (form.tipo === 'taxi'
              ? form.passageiros.some((p) => p.cracha.trim() && crachasNaoEncontrados[p.cracha.trim()])
              : form.cracha.trim() && crachasNaoEncontrados[form.cracha.trim()]) && (
              <label className="marcar">
                <input
                  type="checkbox"
                  checked={salvarNovoColaborador}
                  onChange={(e) => setSalvarNovoColaborador(e.target.checked)}
                />
                Crachá novo na base: salvar colaborador no cadastro da Portaria para autopreencher nos próximos acessos
              </label>
            )}

          {form.tipo === 'taxi' && (
            <fieldset className="grupo-campos">
              <legend>
                Passageiros ({form.passageiros.length} de {MAX_PASSAGEIROS})
              </legend>
              {form.passageiros.map((p, i) => (
                <div key={i} className="bloco-passageiro">
                  <div className="bloco-passageiro-topo">
                    <span>Passageiro {i + 1}{i === 0 ? ' (principal)' : ''}</span>
                    {form.passageiros.length > 1 && (
                      <button type="button" className="botao botao-perigo botao-pequeno" onClick={() => removerPassageiro(i)}>
                        Remover
                      </button>
                    )}
                  </div>
                  <div className="campos">
                    <label className="campo campo-curto">
                      Crachá {crachaOpcional ? '(opcional)' : '*'}
                      <input
                        type="text"
                        placeholder="Bipe ou digite..."
                        value={p.cracha}
                        onChange={(e) => alterarPassageiro(i, 'cracha', e.target.value)}
                        onBlur={(e) => buscarCrachaPassageiro(i, e.target.value)}
                        autoFocus={i === 0}
                      />
                    </label>
                    <label className="campo">
                      Nome *
                      <input type="text" value={p.nome} onChange={(e) => alterarPassageiro(i, 'nome', e.target.value)} />
                    </label>
                  </div>
                  <div className="campos">
                    <label className="campo">
                      Centro de Custo *
                      <select value={p.centro_custo} onChange={(e) => alterarPassageiro(i, 'centro_custo', e.target.value)}>
                        <option value="">Selecione o CC</option>
                        {centrosCusto.map((cc) => (
                          <option key={cc.codigo} value={cc.codigo}>
                            {cc.codigo} — {cc.nome}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="campo">
                      Setor
                      <input type="text" value={p.setor} onChange={(e) => alterarPassageiro(i, 'setor', e.target.value)} />
                    </label>
                  </div>
                </div>
              ))}
              {form.passageiros.length < MAX_PASSAGEIROS && (
                <button type="button" className="botao botao-discreto botao-pequeno" onClick={adicionarPassageiro}>
                  + Adicionar passageiro
                </button>
              )}
            </fieldset>
          )}

          {form.tipo === 'fora_horario' && (
            <>
              <div className="campos">
                <label className="campo">
                  Autorizador *
                  <input
                    type="text"
                    placeholder="Líder / Supervisor que autorizou"
                    value={form.autorizador}
                    onChange={(e) => setForm({ ...form, autorizador: e.target.value })}
                    required
                  />
                </label>
                <label className="campo campo-curto">
                  Nº Crachá Provisório
                  <input
                    type="text"
                    placeholder="Ex.: PROV-12"
                    value={form.cracha_provisorio}
                    onChange={(e) => setForm({ ...form, cracha_provisorio: e.target.value })}
                  />
                </label>
              </div>
              {form.cracha_provisorio && (
                <label className="marcar">
                  <input
                    type="checkbox"
                    checked={form.dupla_batida_confirmada}
                    onChange={(e) => setForm({ ...form, dupla_batida_confirmada: e.target.checked })}
                  />
                  Confirmo que o colaborador foi orientado e realizou a dupla batida (crachá próprio + provisório) *
                </label>
              )}
            </>
          )}

          {form.tipo === 'vestiario' && (
            <div className="campos">
              <label className="campo">
                Autorizador (opcional)
                <input type="text" value={form.autorizador} onChange={(e) => setForm({ ...form, autorizador: e.target.value })} />
              </label>
            </div>
          )}

          {form.tipo === 'uniforme' && (
            <div className="campos">
              <label className="campo">
                Tipo de Vestimenta / Uniforme *
                <input
                  type="text"
                  list="sugestoes-vestimenta"
                  placeholder="Ex.: Conjunto, Camisa, Calça..."
                  value={form.tipo_vestimenta}
                  onChange={(e) => setForm({ ...form, tipo_vestimenta: e.target.value })}
                  required
                />
                <datalist id="sugestoes-vestimenta">
                  {SUGESTOES_VESTIMENTA.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </label>
            </div>
          )}

          {form.tipo === 'taxi' && (
            <div className="campos">
              <label className="campo">
                Autorizador da Corrida *
                <input
                  type="text"
                  value={form.autorizador}
                  onChange={(e) => setForm({ ...form, autorizador: e.target.value })}
                  required
                />
              </label>
              <label className="campo">
                Origem *
                <input
                  type="text"
                  value={form.taxi_origem}
                  onChange={(e) => setForm({ ...form, taxi_origem: e.target.value })}
                  required
                />
              </label>
              <label className="campo">
                Destino *
                <input
                  type="text"
                  placeholder="Bairro / Endereço / Rodoviária"
                  value={form.taxi_destino}
                  onChange={(e) => setForm({ ...form, taxi_destino: e.target.value })}
                  required
                />
              </label>
              <label className="campo campo-curto">
                Valor (R$)
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="Não informado"
                  value={form.taxi_valor}
                  onChange={(e) => setForm({ ...form, taxi_valor: e.target.value })}
                />
                <small>Deixe vazio se não souber</small>
              </label>
              <label className="campo campo-curto">
                Táxi / Placa / Empresa
                <input
                  type="text"
                  placeholder="Ex.: Coopertáxi / ABC1D23"
                  value={form.taxi_empresa_placa}
                  onChange={(e) => setForm({ ...form, taxi_empresa_placa: e.target.value })}
                />
              </label>
            </div>
          )}

          <div className="campos">
            <label className="campo">
              Autorização recebida por
              <select value={form.autorizacao_canal} onChange={(e) => setForm({ ...form, autorizacao_canal: e.target.value })}>
                <option value="">Não informado</option>
                {CANAIS_AUTORIZACAO.map(([valor, rotulo]) => (
                  <option key={valor} value={valor}>
                    {rotulo}
                  </option>
                ))}
              </select>
            </label>
            <label className="campo">
              Autorização confirmada?
              <select
                value={form.autorizacao_confirmada}
                onChange={(e) => setForm({ ...form, autorizacao_confirmada: e.target.value })}
              >
                <option value="">Não perguntado</option>
                <option value="sim">Sim</option>
                <option value="nao">Não</option>
              </select>
            </label>
          </div>

          <label className="campo">
            Observação
            <textarea value={form.observacao} onChange={(e) => setForm({ ...form, observacao: e.target.value })} />
          </label>

          <div className="acoes-rodape">
            <button type="button" className="botao botao-discreto" onClick={() => setModalAberto(false)}>
              Cancelar
            </button>
            <button type="submit" className="botao botao-primario" disabled={salvando}>
              {salvando ? 'Gravando...' : 'Confirmar Registro'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        aberto={Boolean(itemBaixa)}
        titulo={itemBaixa ? (itemBaixa.tipo === 'fora_horario' ? 'Devolver crachá provisório' : 'Registrar saída') : ''}
        subtitulo={itemBaixa ? `${itemBaixa.nome_colaborador} · registrado em ${formatarDataHora(itemBaixa.entrada_em)}` : ''}
        aoFechar={() => setItemBaixa(null)}
      >
        <MensagemStatus tipo="erro">{erroBaixa}</MensagemStatus>
        <form className="formulario" onSubmit={concluirBaixa}>
          <label className="campo">
            Data / Hora da baixa *
            <input
              type="datetime-local"
              value={formBaixa.baixa_local}
              onChange={(e) => setFormBaixa({ ...formBaixa, baixa_local: e.target.value })}
              required
            />
          </label>
          <label className="campo">
            Observação
            <textarea value={formBaixa.observacao} onChange={(e) => setFormBaixa({ ...formBaixa, observacao: e.target.value })} />
          </label>
          <div className="acoes-rodape">
            <button type="button" className="botao botao-discreto" onClick={() => setItemBaixa(null)}>
              Cancelar
            </button>
            <button type="submit" className="botao botao-sucesso" disabled={salvando}>
              {salvando ? 'Gravando...' : 'Confirmar baixa'}
            </button>
          </div>
        </form>
      </Modal>
    </section>
  )
}
