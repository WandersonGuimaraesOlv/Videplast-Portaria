import { useEffect, useMemo, useState } from 'react'
import { chamarApi, enviarFormulario, enviarJson, urlApi } from '../../shared/lib/api.js'
import {
  ROTULO_CATEGORIA_OCORRENCIA,
  agoraParaInputLocal,
  formatarDataHora,
  inputLocalParaIso,
} from '../../shared/lib/formatadores.js'
import { comRegistradoPor, obterRegistradoPor } from '../../shared/lib/turno.js'
import { LIMITE_FOTO_BYTES, formatarTamanhoArquivo, reduzirFoto } from '../../shared/lib/reduzir-foto.js'
import MensagemStatus from '../../shared/components/MensagemStatus.jsx'
import Modal from '../../shared/components/Modal.jsx'

function quemRegistrou(item) {
  if (!item || !item.registrado_por_nome) return ''
  const f = String(item.registrado_por_funcao || '')
  return f ? `${item.registrado_por_nome} (${f.charAt(0).toUpperCase()}${f.slice(1)})` : item.registrado_por_nome
}

export default function Ocorrencias({ usuario, versao, onMudou, abrirModalInicial = false, aoConsumirAtalho }) {
  const [ocorrencias, setOcorrencias] = useState([])
  const [filtroGravidade, setFiltroGravidade] = useState('')
  const [busca, setBusca] = useState('')
  const [erro, setErro] = useState('')
  const [sucesso, setSucesso] = useState('')

  const [modalNova, setModalNova] = useState(false)
  const [erroModal, setErroModal] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [arquivoFoto, setArquivoFoto] = useState(null)
  const [preparandoFoto, setPreparandoFoto] = useState(false)
  const [infoFoto, setInfoFoto] = useState('')
  const [form, setForm] = useState({
    categoria: 'seguranca',
    gravidade: 'baixa',
    portaria_posto: usuario.posto || 'Portaria Principal',
    turno: usuario.turno || '1º Turno',
    titulo: '',
    relato: '',
    envolvidos: '',
    placa_relacionada: '',
    registrado_local: '',
  })

  // Modal de complemento (imutabilidade do relato original)
  const [ocorrenciaComplemento, setOcorrenciaComplemento] = useState(null)
  const [textoComplemento, setTextoComplemento] = useState('')

  const podeOperar = Boolean(usuario.gestor || usuario.operador)

  useEffect(() => {
    chamarApi('/ocorrencias').then((r) => {
      if (r.sucesso) setOcorrencias(r.ocorrencias || [])
      else setErro(r.erro)
    })
  }, [versao])

  useEffect(() => {
    if (abrirModalInicial && podeOperar) {
      abrirNova()
      if (aoConsumirAtalho) aoConsumirAtalho()
    }
  }, [abrirModalInicial, podeOperar])

  function abrirNova() {
    setErroModal('')
    setArquivoFoto(null)
    setInfoFoto('')
    setForm({
      categoria: 'seguranca',
      gravidade: 'baixa',
      portaria_posto: usuario.posto || 'Portaria Principal',
      turno: usuario.turno || '1º Turno',
      titulo: '',
      relato: '',
      envolvidos: '',
      placa_relacionada: '',
      registrado_local: agoraParaInputLocal(),
    })
    setModalNova(true)
  }

  async function escolherFoto(arquivo) {
    setErroModal('')
    if (!arquivo) {
      setArquivoFoto(null)
      setInfoFoto('')
      return
    }
    setPreparandoFoto(true)
    setInfoFoto('Preparando a foto...')
    const r = await reduzirFoto(arquivo, { ladoMaximo: 1600, qualidade: 0.8 })
    setPreparandoFoto(false)
    setArquivoFoto(r.arquivo)
    const tamanho = formatarTamanhoArquivo(r.arquivo.size)
    setInfoFoto(
      r.reduzida
        ? `Foto reduzida para ${r.largura}×${r.altura} px (${tamanho}; original ${formatarTamanhoArquivo(arquivo.size)}).`
        : `Foto pronta (${tamanho}).`
    )
  }

  const fotoGrandeDemais = Boolean(arquivoFoto && arquivoFoto.size > LIMITE_FOTO_BYTES)

  async function salvarNova(e) {
    e.preventDefault()
    if (preparandoFoto) {
      setErroModal('Aguarde a foto terminar de ser preparada.')
      return
    }
    if (fotoGrandeDemais) {
      setErroModal(`A foto tem ${formatarTamanhoArquivo(arquivoFoto.size)} e o limite é 5 MB. Escolha outra foto ou tire a foto com resolução menor.`)
      return
    }
    setSalvando(true)
    setErroModal('')
    const fd = new FormData()
    const registradoPor = obterRegistradoPor()
    if (registradoPor) fd.append('registrado_por', registradoPor)
    fd.append('categoria', form.categoria)
    fd.append('gravidade', form.gravidade)
    fd.append('portaria_posto', form.portaria_posto)
    fd.append('turno', form.turno)
    fd.append('titulo', form.titulo)
    fd.append('relato', form.relato)
    fd.append('envolvidos', form.envolvidos)
    fd.append('placa_relacionada', form.placa_relacionada)
    fd.append('registrado_em', inputLocalParaIso(form.registrado_local))
    if (arquivoFoto) fd.append('foto', arquivoFoto, arquivoFoto.name || 'foto.jpg')

    const r = await enviarFormulario('/ocorrencias', fd)
    setSalvando(false)
    if (!r.sucesso) {
      setErroModal(r.erro)
      return
    }
    setModalNova(false)
    setSucesso('Ocorrência registrada no livro oficial da guarita.')
    onMudou()
  }

  async function salvarComplemento(e) {
    e.preventDefault()
    if (!ocorrenciaComplemento) return
    setSalvando(true)
    setErroModal('')
    const r = await enviarJson(`/ocorrencias/${ocorrenciaComplemento.id}/complementos`, 'POST', comRegistradoPor({ texto: textoComplemento }))
    setSalvando(false)
    if (!r.sucesso) {
      setErroModal(r.erro)
      return
    }
    setOcorrenciaComplemento(null)
    setTextoComplemento('')
    setSucesso('Complemento anexado à ocorrência.')
    onMudou()
  }

  const filtradas = useMemo(() => {
    const termo = busca.trim().toUpperCase()
    return ocorrencias.filter((o) => {
      if (filtroGravidade && o.gravidade !== filtroGravidade) return false
      if (!termo) return true
      return `${o.titulo} ${o.relato} ${o.envolvidos} ${o.placa_relacionada} ${o.portaria_posto} ${o.criado_por_nome} ${o.registrado_por_nome || ''}`
        .toUpperCase()
        .includes(termo)
    })
  }, [ocorrencias, filtroGravidade, busca])

  return (
    <section className="cartao">
      <div className="cabecalho-cartao">
        <div>
          <h2>Livro de Ocorrências da Guarita (Registro Imutável)</h2>
          <p className="explicacao">
            Nenhum registro passado pode ser editado ou apagado. Caso surjam novas informações, adicione um complemento identificado.
          </p>
        </div>
        {podeOperar && (
          <button type="button" className="botao botao-primario" onClick={abrirNova}>
            + Nova Ocorrência
          </button>
        )}
      </div>

      <MensagemStatus tipo="erro">{erro}</MensagemStatus>
      <MensagemStatus tipo="sucesso">{sucesso}</MensagemStatus>

      <div className="filtros">
        <label className="campo campo-curto">
          Gravidade
          <select value={filtroGravidade} onChange={(e) => setFiltroGravidade(e.target.value)}>
            <option value="">Todas ({ocorrencias.length})</option>
            <option value="critica">Crítica</option>
            <option value="alta">Alta</option>
            <option value="media">Média</option>
            <option value="baixa">Baixa / Rotina</option>
          </select>
        </label>
        <label className="campo campo-busca">
          Buscar por título, relato, placa, envolvidos ou operador
          <input type="search" placeholder="Digite para filtrar o livro..." value={busca} onChange={(e) => setBusca(e.target.value)} />
        </label>
      </div>

      {filtradas.length === 0 ? (
        <p className="vazio">Nenhuma ocorrência registrada para este filtro.</p>
      ) : (
        <div className="lista-ocorrencias">
          {filtradas.map((o) => (
            <article key={o.id} className={`item-ocorrencia gravidade-${o.gravidade}`}>
              <div className="ocorrencia-cabecalho">
                <div>
                  <strong>
                    #{o.id} — {o.titulo}
                  </strong>
                  <div className="acoes" style={{ marginTop: '.25rem' }}>
                    <span className="selo">{ROTULO_CATEGORIA_OCORRENCIA[o.categoria] || o.categoria}</span>
                    <span
                      className={`selo ${
                        o.gravidade === 'critica' || o.gravidade === 'alta'
                          ? 'selo-ruim'
                          : o.gravidade === 'media'
                            ? 'selo-atencao'
                            : 'selo-ok'
                      }`}
                    >
                      Gravidade: {o.gravidade.toUpperCase()}
                    </span>
                    <span className="selo">{o.portaria_posto} · {o.turno}</span>
                    {o.placa_relacionada && <span className="placa-badge">{o.placa_relacionada}</span>}
                  </div>
                </div>
                <div style={{ textAlign: 'right', fontSize: '.8rem', color: '#64748b' }}>
                  <div>{formatarDataHora(o.registrado_em)}</div>
                  <div>Registrado por {quemRegistrou(o) || o.criado_por_nome || o.criado_por || '—'}</div>
                </div>
              </div>

              <p className="texto-multilinha" style={{ marginTop: '.25rem' }}>{o.relato}</p>
              {o.envolvidos && (
                <small style={{ color: '#475569' }}>
                  <strong>Envolvidos:</strong> {o.envolvidos}
                </small>
              )}

              {o.foto_url && (
                <div>
                  <a
                    href={o.foto_url.startsWith('/fotos/') ? urlApi(o.foto_url) : o.foto_url}
                    target="_blank"
                    rel="noreferrer"
                    className="botao botao-discreto botao-pequeno"
                  >
                    Ver foto anexada
                  </a>
                </div>
              )}

              {Array.isArray(o.complementos) && o.complementos.length > 0 && (
                <div className="complementos-lista">
                  {o.complementos.map((c, idx) => (
                    <div key={idx} className="complemento-item">
                      <div>
                        <strong>{quemRegistrou(c) || c.autor_nome || c.autor_cracha}</strong>{' '}
                        <span style={{ color: '#64748b', fontSize: '.76rem' }}>({formatarDataHora(c.criado_em)})</span>
                      </div>
                      <div className="texto-multilinha">{c.texto}</div>
                    </div>
                  ))}
                </div>
              )}

              {podeOperar && (
                <div>
                  <button
                    type="button"
                    className="botao botao-discreto botao-pequeno"
                    onClick={() => {
                      setErroModal('')
                      setTextoComplemento('')
                      setOcorrenciaComplemento(o)
                    }}
                  >
                    + Adicionar Complemento
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      <Modal
        aberto={modalNova}
        titulo="Registrar Ocorrência no Livro da Guarita"
        subtitulo="Atenção: após gravado, o relato torna-se permanente para auditoria."
        aoFechar={() => setModalNova(false)}
      >
        <MensagemStatus tipo="erro">{erroModal}</MensagemStatus>
        <form className="formulario" onSubmit={salvarNova}>
          <div className="campos">
            <label className="campo">
              Categoria *
              <select value={form.categoria} onChange={(e) => setForm({ ...form, categoria: e.target.value })}>
                {Object.entries(ROTULO_CATEGORIA_OCORRENCIA).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label className="campo campo-curto">
              Gravidade *
              <select value={form.gravidade} onChange={(e) => setForm({ ...form, gravidade: e.target.value })}>
                <option value="baixa">Baixa / Rotina</option>
                <option value="media">Média</option>
                <option value="alta">Alta</option>
                <option value="critica">Crítica</option>
              </select>
            </label>
            <label className="campo">
              Data / Hora *
              <input
                type="datetime-local"
                value={form.registrado_local}
                onChange={(e) => setForm({ ...form, registrado_local: e.target.value })}
                required
              />
            </label>
          </div>

          <div className="campos">
            <label className="campo">
              Posto da Portaria *
              <input
                type="text"
                value={form.portaria_posto}
                onChange={(e) => setForm({ ...form, portaria_posto: e.target.value })}
                required
              />
            </label>
            <label className="campo campo-curto">
              Turno *
              <select value={form.turno} onChange={(e) => setForm({ ...form, turno: e.target.value })}>
                <option value="1º Turno">1º Turno</option>
                <option value="2º Turno">2º Turno</option>
                <option value="3º Turno">3º Turno</option>
                <option value="Comercial">Comercial</option>
              </select>
            </label>
            <label className="campo campo-curto">
              Placa Relacionada
              <input
                type="text"
                placeholder="Opcional"
                value={form.placa_relacionada}
                onChange={(e) => setForm({ ...form, placa_relacionada: e.target.value.toUpperCase() })}
              />
            </label>
          </div>

          <label className="campo">
            Título Resumido *
            <input
              type="text"
              placeholder="Ex.: Falha na cancela de saída / Motorista sem EPI no pátio"
              value={form.titulo}
              onChange={(e) => setForm({ ...form, titulo: e.target.value })}
              required
            />
          </label>

          <label className="campo">
            Relato Detalhado *
            <textarea
              placeholder="Descreva objetivamente o que ocorreu e as providências tomadas..."
              value={form.relato}
              onChange={(e) => setForm({ ...form, relato: e.target.value })}
              required
            />
          </label>

          <div className="campos">
            <label className="campo">
              Pessoas / Empresas Envolvidas
              <input
                type="text"
                value={form.envolvidos}
                onChange={(e) => setForm({ ...form, envolvidos: e.target.value })}
              />
            </label>
            <label className="campo">
              Foto (JPG, PNG ou WebP — opcional)
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => escolherFoto(e.target.files?.[0] || null)} />
              {infoFoto && !fotoGrandeDemais && <small>{infoFoto}</small>}
            </label>
          </div>
          {fotoGrandeDemais && (
            <MensagemStatus tipo="alerta">
              Mesmo reduzida, a foto ficou com {formatarTamanhoArquivo(arquivoFoto.size)} e o servidor só aceita até 5 MB. Escolha outra foto.
            </MensagemStatus>
          )}

          <div className="acoes-rodape">
            <button type="button" className="botao botao-discreto" onClick={() => setModalNova(false)}>
              Cancelar
            </button>
            <button type="submit" className="botao botao-primario" disabled={salvando || preparandoFoto || fotoGrandeDemais}>
              {salvando ? 'Gravando...' : preparandoFoto ? 'Preparando foto...' : 'Gravar no Livro Oficial'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        aberto={Boolean(ocorrenciaComplemento)}
        titulo={ocorrenciaComplemento ? `Adicionar Complemento — Ocorrência #${ocorrenciaComplemento.id}` : ''}
        subtitulo="O relato original permanece intacto; seu complemento ficará registrado com seu nome e horário."
        aoFechar={() => setOcorrenciaComplemento(null)}
      >
        <MensagemStatus tipo="erro">{erroModal}</MensagemStatus>
        <form className="formulario" onSubmit={salvarComplemento}>
          <label className="campo">
            Texto do Complemento / Desfecho *
            <textarea
              value={textoComplemento}
              onChange={(e) => setTextoComplemento(e.target.value)}
              placeholder="Informe a atualização, retorno da manutenção ou providência tomada..."
              required
              autoFocus
            />
          </label>
          <div className="acoes-rodape">
            <button type="button" className="botao botao-discreto" onClick={() => setOcorrenciaComplemento(null)}>
              Cancelar
            </button>
            <button type="submit" className="botao botao-primario" disabled={salvando}>
              {salvando ? 'Salvando...' : 'Anexar Complemento'}
            </button>
          </div>
        </form>
      </Modal>
    </section>
  )
}
