import { useEffect, useState } from 'react'
import { apagar, chamarApi, enviarFormulario, enviarJson } from '../../shared/lib/api.js'
import { formatarNumero } from '../../shared/lib/formatadores.js'
import MensagemStatus from '../../shared/components/MensagemStatus.jsx'

const VEICULO_VAZIO = { placa: '', descricao: '', tipo: 'caminhao', ultimo_km: '', motorista_padrao: '', situacao: 'no_patio' }
const OPERADOR_VAZIO = { cracha: '', nome: '', funcao: 'porteiro', posto_padrao: 'Portaria Principal', turno_padrao: '1º Turno' }
const COLAB_VAZIO = { cracha: '', nome: '', setor: '', centro_custo: '' }

const ROTULO_SITUACAO = { no_patio: 'No pátio', em_viagem: 'Na rua', manutencao: 'Manutenção', inativo: 'Inativo' }
const ROTULO_TIPO = { caminhao: 'Caminhão', carreta: 'Carreta', utilitario: 'Utilitário', leve: 'Leve' }
const ROTULO_FUNCAO = { porteiro: 'Porteiro', vigilante: 'Vigilante' }
const ROTULO_PAPEL = { gerente: 'Gerente (vê tudo, consulta)', expedicao: 'Expedição (só Frota)', almoxarifado: 'Almoxarifado (retiradas e exportar)' }

export default function Equipe({ usuario, versao, onMudou }) {
  const [equipe, setEquipe] = useState({ operadores: [], supervisores: [], gestores: [], centrosCusto: [], perfis: [] })
  const [frota, setFrota] = useState({ veiculos: [], motoristas: [] })
  const [erro, setErro] = useState('')
  const [sucesso, setSucesso] = useState('')

  // Formulários rápidos
  const [novoVeiculo, setNovoVeiculo] = useState(VEICULO_VAZIO)
  const [editandoPlaca, setEditandoPlaca] = useState('')
  const [novoMotorista, setNovoMotorista] = useState({ nome: '', cracha: '', telefone: '' })
  const [novoOperador, setNovoOperador] = useState(OPERADOR_VAZIO)
  const [novoSup, setNovoSup] = useState({ cracha: '', nome: '', centro_custo: '' })
  const [novoGestor, setNovoGestor] = useState({ cracha: '', nome: '' })
  const [novoPerfil, setNovoPerfil] = useState({ cracha: '', nome: '', papel: 'gerente' })

  // Cadastro de colaboradores (fora da base de crachás)
  const [buscaColab, setBuscaColab] = useState('')
  const [colaboradores, setColaboradores] = useState([])
  const [carregandoColab, setCarregandoColab] = useState(true)
  const [novoColab, setNovoColab] = useState(COLAB_VAZIO)
  const [arquivoRh, setArquivoRh] = useState(null)
  const [importacaoRh, setImportacaoRh] = useState(null)
  const [importandoRh, setImportandoRh] = useState(false)

  useEffect(() => {
    Promise.all([chamarApi('/equipe'), chamarApi('/frota')]).then(([rEq, rFr]) => {
      if (rEq.sucesso) setEquipe({ operadores: [], supervisores: [], gestores: [], centrosCusto: [], perfis: [], ...rEq })
      else setErro(rEq.erro)
      if (rFr.sucesso) setFrota({ veiculos: rFr.veiculos || [], motoristas: rFr.motoristas || [] })
    })
  }, [versao])

  useEffect(() => {
    let ativo = true
    const t = setTimeout(() => {
      setCarregandoColab(true)
      const qs = buscaColab.trim() ? `?busca=${encodeURIComponent(buscaColab.trim())}` : ''
      chamarApi(`/cadastro-colaboradores${qs}`).then((r) => {
        if (!ativo) return
        setCarregandoColab(false)
        if (r.sucesso) setColaboradores(r.colaboradores || r.cadastro || [])
        else setErro(r.erro)
      })
    }, 300)
    return () => {
      ativo = false
      clearTimeout(t)
    }
  }, [buscaColab, versao])

  function avisar(texto) {
    setErro('')
    setSucesso(texto)
  }

  // ---------- Veículos ----------
  function editarVeiculo(v) {
    setEditandoPlaca(v.placa)
    setNovoVeiculo({
      placa: v.placa,
      descricao: v.descricao || '',
      tipo: v.tipo || 'caminhao',
      ultimo_km: v.ultimo_km !== null && v.ultimo_km !== undefined ? String(v.ultimo_km) : '',
      motorista_padrao: v.motorista_padrao || '',
      situacao: v.situacao === 'em_viagem' ? '' : v.situacao || 'no_patio',
    })
    setSucesso('')
    setErro('')
    document.getElementById('form-veiculo')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  function cancelarEdicaoVeiculo() {
    setEditandoPlaca('')
    setNovoVeiculo(VEICULO_VAZIO)
  }

  const veiculoEmEdicao = editandoPlaca ? frota.veiculos.find((v) => v.placa === editandoPlaca) : null
  const kmBaixando =
    Boolean(veiculoEmEdicao) && Number(novoVeiculo.ultimo_km) > 0 && Number(novoVeiculo.ultimo_km) < Number(veiculoEmEdicao.ultimo_km)

  async function salvarVeiculo(e) {
    e.preventDefault()
    setErro('')
    const corpo = { ...novoVeiculo }
    // campos vazios não apagam o que já existe (a API ignora); KM só vai se informado
    if (corpo.ultimo_km === '') delete corpo.ultimo_km
    else corpo.ultimo_km = Number(corpo.ultimo_km) || 0
    if (!corpo.situacao) delete corpo.situacao
    const r = await enviarJson('/frota/veiculos', 'POST', corpo)
    if (!r.sucesso) return setErro(r.erro)
    avisar(`Veículo ${r.veiculo ? r.veiculo.placa : corpo.placa} ${editandoPlaca ? 'atualizado' : 'salvo no cadastro mestre'}.`)
    cancelarEdicaoVeiculo()
    onMudou()
  }

  async function salvarMotorista(e) {
    e.preventDefault()
    setErro('')
    const r = await enviarJson('/frota/motoristas', 'POST', novoMotorista)
    if (!r.sucesso) return setErro(r.erro)
    setNovoMotorista({ nome: '', cracha: '', telefone: '' })
    avisar(`Motorista ${r.motorista.nome} cadastrado.`)
    onMudou()
  }

  async function salvarOperador(e) {
    e.preventDefault()
    setErro('')
    const r = await enviarJson('/equipe/operadores', 'POST', novoOperador)
    if (!r.sucesso) return setErro(r.erro)
    setNovoOperador(OPERADOR_VAZIO)
    avisar(`${ROTULO_FUNCAO[novoOperador.funcao] || 'Operador'} ${r.operador ? r.operador.nome : novoOperador.nome} liberado na guarita.`)
    onMudou()
  }

  async function salvarSupervisor(e) {
    e.preventDefault()
    setErro('')
    const r = await enviarJson('/equipe/supervisores', 'POST', novoSup)
    if (!r.sucesso) return setErro(r.erro)
    setNovoSup({ cracha: '', nome: '', centro_custo: '' })
    avisar('Supervisor vinculado ao centro de custo.')
    onMudou()
  }

  async function salvarGestor(e) {
    e.preventDefault()
    setErro('')
    const r = await enviarJson('/equipe/gestores', 'POST', novoGestor)
    if (!r.sucesso) return setErro(r.erro)
    setNovoGestor({ cracha: '', nome: '' })
    avisar('Gestor adicionado.')
    onMudou()
  }

  async function salvarPerfil(e) {
    e.preventDefault()
    setErro('')
    const r = await enviarJson('/equipe/perfis', 'POST', novoPerfil)
    if (!r.sucesso) return setErro(r.erro)
    avisar(`Perfil ${ROTULO_PAPEL[novoPerfil.papel] || novoPerfil.papel} dado a ${novoPerfil.nome || novoPerfil.cracha}.`)
    setNovoPerfil({ cracha: '', nome: '', papel: novoPerfil.papel })
    onMudou()
  }

  async function removerPerfil(p) {
    if (!window.confirm(`Tirar o perfil "${p.papel}" de ${p.nome || p.cracha}?`)) return
    const r = await apagar(`/equipe/perfis/${encodeURIComponent(p.cracha)}/${encodeURIComponent(p.papel)}`)
    if (!r.sucesso) return setErro(r.erro)
    avisar('Perfil removido.')
    onMudou()
  }

  // ---------- Cadastro de colaboradores ----------
  async function salvarColaborador(e) {
    e.preventDefault()
    setErro('')
    const r = await enviarJson('/cadastro-colaboradores', 'POST', novoColab)
    if (!r.sucesso) return setErro(r.erro)
    avisar(`Colaborador ${novoColab.nome} (${novoColab.cracha}) incluído no cadastro da Portaria.`)
    setNovoColab(COLAB_VAZIO)
    onMudou()
  }

  async function excluirColaborador(c) {
    if (!window.confirm(`Excluir ${c.nome} (crachá ${c.cracha}) do cadastro da Portaria? Os registros antigos dele continuam.`)) return
    const r = await apagar(`/cadastro-colaboradores/${encodeURIComponent(c.cracha)}`)
    if (!r.sucesso) return setErro(r.erro)
    avisar(`${c.nome} excluído do cadastro.`)
    onMudou()
  }

  async function importarRh(gravar) {
    if (!arquivoRh) return
    setImportandoRh(true)
    setErro('')
    setSucesso('')
    const fd = new FormData()
    fd.append('planilha', arquivoRh)
    if (gravar) fd.append('gravar', 'sim')
    const r = await enviarFormulario('/cadastro-colaboradores/importar', fd)
    setImportandoRh(false)
    if (!r.sucesso) return setErro(r.erro)
    const imp = r.importacao || {}
    setImportacaoRh({ ...imp, gravado: gravar })
    if (gravar) {
      avisar(`Relatório do RH gravado: ${imp.novos || 0} novo(s) e ${imp.atualizados || 0} atualizado(s).`)
      onMudou()
    }
  }

  return (
    <div className="conteudo">
      <MensagemStatus tipo="erro">{erro}</MensagemStatus>
      <MensagemStatus tipo="sucesso">{sucesso}</MensagemStatus>

      {/* 1. Cadastro Mestre de Veículos da Frota */}
      <section className="cartao">
        <h2>Cadastro Mestre de Veículos da Frota ({frota.veiculos.length})</h2>
        <p className="explicacao">
          Cada placa cadastrada aqui fica disponível para saída rápida na guarita, mantendo o último KM sincronizado. Para mudar uma placa, clique em{' '}
          <strong>Editar</strong>: campos deixados em branco não apagam o que já existe.
        </p>

        <form id="form-veiculo" className="campos" style={{ alignItems: 'flex-end', marginBottom: '1rem' }} onSubmit={salvarVeiculo}>
          <label className="campo campo-curto">
            Placa *
            <input
              type="text"
              placeholder="ONY9224"
              value={novoVeiculo.placa}
              onChange={(e) => setNovoVeiculo({ ...novoVeiculo, placa: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })}
              readOnly={Boolean(editandoPlaca)}
              required
            />
          </label>
          <label className="campo">
            Modelo / Descrição
            <input
              type="text"
              placeholder="Ex.: Volvo FH / Caminhão Truck"
              value={novoVeiculo.descricao}
              onChange={(e) => setNovoVeiculo({ ...novoVeiculo, descricao: e.target.value })}
            />
          </label>
          <label className="campo campo-curto">
            Tipo
            <select value={novoVeiculo.tipo} onChange={(e) => setNovoVeiculo({ ...novoVeiculo, tipo: e.target.value })}>
              <option value="caminhao">Caminhão</option>
              <option value="carreta">Carreta</option>
              <option value="utilitario">Utilitário</option>
              <option value="leve">Leve</option>
            </select>
          </label>
          <label className="campo campo-curto">
            KM Atual {editandoPlaca ? '' : '*'}
            <input
              type="number"
              min="0"
              placeholder={editandoPlaca ? 'manter' : '0'}
              value={novoVeiculo.ultimo_km}
              onChange={(e) => setNovoVeiculo({ ...novoVeiculo, ultimo_km: e.target.value })}
              required={!editandoPlaca}
            />
          </label>
          {/* Corrigir um KM digitado errado para mais: a API só baixa o KM com o motivo */}
          {kmBaixando && (
            <label className="campo">
              Motivo da correção do KM *
              <input
                type="text"
                placeholder="Ex.: digitado com um número a mais na chegada"
                value={novoVeiculo.motivo || ''}
                onChange={(e) => setNovoVeiculo({ ...novoVeiculo, motivo: e.target.value })}
                required
              />
            </label>
          )}
          <label className="campo">
            Motorista Padrão
            <input
              type="text"
              list="lista-motoristas-equipe"
              value={novoVeiculo.motorista_padrao}
              onChange={(e) => setNovoVeiculo({ ...novoVeiculo, motorista_padrao: e.target.value })}
            />
            <datalist id="lista-motoristas-equipe">
              {frota.motoristas.map((m) => (
                <option key={m.id} value={m.nome} />
              ))}
            </datalist>
          </label>
          <label className="campo campo-curto">
            Situação
            <select value={novoVeiculo.situacao} onChange={(e) => setNovoVeiculo({ ...novoVeiculo, situacao: e.target.value })}>
              {editandoPlaca && !novoVeiculo.situacao && <option value="">Na rua (manter)</option>}
              <option value="no_patio">No pátio (disponível)</option>
              <option value="manutencao">Manutenção</option>
              <option value="inativo">Inativo</option>
            </select>
          </label>
          <div className="acoes">
            <button type="submit" className="botao botao-primario">
              {editandoPlaca ? 'Salvar alterações' : 'Salvar Placa'}
            </button>
            {editandoPlaca && (
              <button type="button" className="botao botao-discreto" onClick={cancelarEdicaoVeiculo}>
                Cancelar edição
              </button>
            )}
          </div>
        </form>

        {frota.veiculos.length === 0 ? (
          <p className="vazio">Nenhum veículo cadastrado.</p>
        ) : (
          <div className="tabela-rolagem">
            <table className="tabela-itens">
              <thead>
                <tr>
                  <th>Placa</th>
                  <th>Descrição / Tipo</th>
                  <th>Último KM</th>
                  <th>Motorista padrão</th>
                  <th>Situação</th>
                  <th>Ação</th>
                </tr>
              </thead>
              <tbody>
                {frota.veiculos.map((v) => (
                  <tr key={v.placa} className={editandoPlaca === v.placa ? 'linha-destaque' : ''}>
                    <td data-rotulo="Placa" className="celula-destaque">
                      <span className="placa-badge">{v.placa}</span>
                    </td>
                    <td data-rotulo="Veículo">{[v.descricao, ROTULO_TIPO[v.tipo] || v.tipo].filter(Boolean).join(' · ') || '—'}</td>
                    <td data-rotulo="Último KM" className="codigo">
                      {formatarNumero(v.ultimo_km)} km
                    </td>
                    <td data-rotulo="Motorista">{v.motorista_padrao || '—'}</td>
                    <td data-rotulo="Situação">
                      <span
                        className={`selo ${
                          v.situacao === 'inativo' ? 'selo-ruim' : v.situacao === 'manutencao' ? 'selo-atencao' : v.situacao === 'em_viagem' ? 'selo-info' : 'selo-ok'
                        }`}
                      >
                        {ROTULO_SITUACAO[v.situacao] || v.situacao || '—'}
                      </span>
                    </td>
                    <td data-rotulo="Ação">
                      <button type="button" className="botao botao-discreto botao-pequeno" onClick={() => editarVeiculo(v)}>
                        Editar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 2. Motoristas e Operadores de Guarita */}
      <div className="grade-dupla">
        <section className="cartao">
          <h2>Motoristas Cadastrados ({frota.motoristas.length})</h2>
          <form className="campos" style={{ alignItems: 'flex-end', marginBottom: '.85rem' }} onSubmit={salvarMotorista}>
            <label className="campo">
              Nome do Motorista *
              <input
                type="text"
                value={novoMotorista.nome}
                onChange={(e) => setNovoMotorista({ ...novoMotorista, nome: e.target.value })}
                required
              />
            </label>
            <label className="campo campo-curto">
              Crachá
              <input
                type="text"
                value={novoMotorista.cracha}
                onChange={(e) => setNovoMotorista({ ...novoMotorista, cracha: e.target.value })}
              />
            </label>
            <button type="submit" className="botao botao-primario">
              Adicionar
            </button>
          </form>
          <div className="etiquetas">
            {frota.motoristas.map((m) => (
              <span key={m.id} className="etiqueta">
                {m.nome}
                <button
                  type="button"
                  title="Remover motorista"
                  onClick={async () => {
                    await apagar(`/frota/motoristas/${m.id}`)
                    onMudou()
                  }}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        </section>

        <section className="cartao">
          <h2>Porteiros e Vigilantes da Guarita ({equipe.operadores.length})</h2>
          <p className="explicacao">
            Usuários do Portal de Acesso que lançam na guarita. Cada turno é aberto com um <strong>porteiro</strong> e um <strong>vigilante</strong>.
            Para mudar a função, salve de novo o mesmo crachá.
          </p>
          <form className="campos" style={{ alignItems: 'flex-end', marginBottom: '.85rem' }} onSubmit={salvarOperador}>
            <label className="campo campo-curto">
              Login / Crachá *
              <input
                type="text"
                placeholder="Ex.: jade ou 18420"
                value={novoOperador.cracha}
                onChange={(e) => setNovoOperador({ ...novoOperador, cracha: e.target.value })}
                required
              />
            </label>
            <label className="campo">
              Nome na Guarita *
              <input
                type="text"
                placeholder="Ex.: JADE"
                value={novoOperador.nome}
                onChange={(e) => setNovoOperador({ ...novoOperador, nome: e.target.value })}
                required
              />
            </label>
            <label className="campo campo-curto">
              Função *
              <select value={novoOperador.funcao} onChange={(e) => setNovoOperador({ ...novoOperador, funcao: e.target.value })}>
                <option value="porteiro">Porteiro</option>
                <option value="vigilante">Vigilante</option>
              </select>
            </label>
            <button type="submit" className="botao botao-primario">
              Liberar
            </button>
          </form>
          <div className="etiquetas">
            {equipe.operadores.map((op) => (
              <span key={op.cracha} className="etiqueta">
                {op.nome} ({op.cracha}) · {ROTULO_FUNCAO[op.funcao] || 'sem função'}
                <button
                  type="button"
                  title="Editar função"
                  onClick={() =>
                    setNovoOperador({
                      cracha: op.cracha,
                      nome: op.nome || '',
                      funcao: op.funcao || 'porteiro',
                      posto_padrao: op.posto_padrao || 'Portaria Principal',
                      turno_padrao: op.turno_padrao || '1º Turno',
                    })
                  }
                >
                  ✎
                </button>
                <button
                  type="button"
                  title="Remover operador"
                  onClick={async () => {
                    if (!window.confirm(`Remover ${op.nome || op.cracha} da guarita?`)) return
                    await apagar(`/equipe/operadores/${encodeURIComponent(op.cracha)}`)
                    onMudou()
                  }}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        </section>
      </div>

      {/* 3. Supervisores de CC e Gestores TI */}
      <div className="grade-dupla">
        <section className="cartao">
          <h2>Supervisores por Centro de Custo ({equipe.supervisores.length})</h2>
          <p className="explicacao">Veem tudo (só consulta). O CC fica como informação do supervisor.</p>
          <form className="campos" style={{ alignItems: 'flex-end', marginBottom: '.85rem' }} onSubmit={salvarSupervisor}>
            <label className="campo campo-curto">
              Crachá / Login *
              <input type="text" value={novoSup.cracha} onChange={(e) => setNovoSup({ ...novoSup, cracha: e.target.value })} required />
            </label>
            <label className="campo">
              Nome
              <input type="text" value={novoSup.nome} onChange={(e) => setNovoSup({ ...novoSup, nome: e.target.value })} />
            </label>
            <label className="campo">
              Centro de Custo *
              <select value={novoSup.centro_custo} onChange={(e) => setNovoSup({ ...novoSup, centro_custo: e.target.value })} required>
                <option value="">Escolha...</option>
                {equipe.centrosCusto.map((cc) => (
                  <option key={cc.codigo} value={cc.codigo}>
                    {cc.codigo} — {cc.nome}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="botao botao-primario">
              Vincular
            </button>
          </form>
          <div className="etiquetas">
            {equipe.supervisores.map((s) => (
              <span key={`${s.cracha}-${s.centro_custo}`} className="etiqueta">
                {s.nome || s.cracha} → {s.centro_custo}
                <button
                  type="button"
                  onClick={async () => {
                    await apagar(`/equipe/supervisores/${encodeURIComponent(s.cracha)}/${encodeURIComponent(s.centro_custo)}`)
                    onMudou()
                  }}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        </section>

        <section className="cartao">
          <h2>Gestores da Plataforma — TI / Patrimonial ({equipe.gestores.length})</h2>
          <form className="campos" style={{ alignItems: 'flex-end', marginBottom: '.85rem' }} onSubmit={salvarGestor}>
            <label className="campo">
              Crachá / Login no Portal *
              <input
                type="text"
                placeholder="Ex.: nome.sobrenome"
                value={novoGestor.cracha}
                onChange={(e) => setNovoGestor({ ...novoGestor, cracha: e.target.value })}
                required
              />
            </label>
            <label className="campo">
              Nome
              <input type="text" value={novoGestor.nome} onChange={(e) => setNovoGestor({ ...novoGestor, nome: e.target.value })} />
            </label>
            <button type="submit" className="botao botao-primario">
              Adicionar
            </button>
          </form>
          <div className="etiquetas">
            {equipe.gestores.map((g) => (
              <span key={g.cracha} className="etiqueta">
                {g.nome || g.cracha} ({g.cracha})
                {g.cracha !== usuario.cracha && (
                  <button
                    type="button"
                    onClick={async () => {
                      const r = await apagar(`/equipe/gestores/${encodeURIComponent(g.cracha)}`)
                      if (!r.sucesso) setErro(r.erro)
                      else onMudou()
                    }}
                  >
                    ×
                  </button>
                )}
              </span>
            ))}
          </div>
        </section>
      </div>

      {/* 4. Perfis de acesso extras */}
      <section className="cartao">
        <h2>Perfis de acesso ({(equipe.perfis || []).length})</h2>
        <p className="explicacao">
          <strong>Gerente</strong>: vê todas as abas, só consulta. <strong>Expedição</strong>: só a Frota Interna (KM e viagens), sem lançar.{' '}
          <strong>Almoxarifado</strong>: consulta as retiradas fora de hora, exporta e dá a baixa SAP.
        </p>
        <form className="campos" style={{ alignItems: 'flex-end', marginBottom: '.85rem' }} onSubmit={salvarPerfil}>
          <label className="campo campo-curto">
            Crachá / Login *
            <input type="text" value={novoPerfil.cracha} onChange={(e) => setNovoPerfil({ ...novoPerfil, cracha: e.target.value })} required />
          </label>
          <label className="campo">
            Nome
            <input type="text" value={novoPerfil.nome} onChange={(e) => setNovoPerfil({ ...novoPerfil, nome: e.target.value })} />
          </label>
          <label className="campo">
            Perfil *
            <select value={novoPerfil.papel} onChange={(e) => setNovoPerfil({ ...novoPerfil, papel: e.target.value })}>
              <option value="gerente">{ROTULO_PAPEL.gerente}</option>
              <option value="expedicao">{ROTULO_PAPEL.expedicao}</option>
              <option value="almoxarifado">{ROTULO_PAPEL.almoxarifado}</option>
            </select>
          </label>
          <button type="submit" className="botao botao-primario">
            Dar perfil
          </button>
        </form>
        {(equipe.perfis || []).length === 0 ? (
          <p className="vazio">Nenhum perfil extra cadastrado.</p>
        ) : (
          <div className="etiquetas">
            {equipe.perfis.map((p) => (
              <span key={`${p.cracha}-${p.papel}`} className="etiqueta">
                {p.nome || p.cracha} ({p.cracha}) · {(ROTULO_PAPEL[p.papel] || p.papel).split(' (')[0]}
                <button type="button" title="Tirar perfil" onClick={() => removerPerfil(p)}>
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
      </section>

      {/* 5. Cadastro de colaboradores fora da base de crachás */}
      <section className="cartao">
        <h2>Cadastro de colaboradores (fora da base de crachás)</h2>
        <p className="explicacao">
          Quem foi contratado e ainda não está na base de crachás do RH. A guarita encontra essas pessoas pelo crachá do mesmo jeito que as da base.
        </p>

        <form className="campos" style={{ alignItems: 'flex-end', marginBottom: '.85rem' }} onSubmit={salvarColaborador}>
          <label className="campo campo-curto">
            Crachá / Matrícula *
            <input type="text" value={novoColab.cracha} onChange={(e) => setNovoColab({ ...novoColab, cracha: e.target.value.trim() })} required />
          </label>
          <label className="campo">
            Nome *
            <input type="text" value={novoColab.nome} onChange={(e) => setNovoColab({ ...novoColab, nome: e.target.value })} required />
          </label>
          <label className="campo">
            Setor
            <input type="text" value={novoColab.setor} onChange={(e) => setNovoColab({ ...novoColab, setor: e.target.value })} />
          </label>
          <label className="campo campo-curto">
            Centro de custo
            <input
              type="text"
              list="lista-cc-cadastro"
              value={novoColab.centro_custo}
              onChange={(e) => setNovoColab({ ...novoColab, centro_custo: e.target.value })}
            />
            <datalist id="lista-cc-cadastro">
              {equipe.centrosCusto.map((cc) => (
                <option key={cc.codigo} value={cc.codigo}>
                  {cc.nome}
                </option>
              ))}
            </datalist>
          </label>
          <button type="submit" className="botao botao-primario">
            Incluir
          </button>
        </form>

        <div className="filtros">
          <label className="campo campo-busca">
            Buscar no cadastro
            <input type="search" placeholder="Crachá, nome ou setor" value={buscaColab} onChange={(e) => setBuscaColab(e.target.value)} />
          </label>
        </div>

        {carregandoColab && colaboradores.length === 0 ? (
          <p className="vazio">Carregando cadastro...</p>
        ) : colaboradores.length === 0 ? (
          <p className="vazio">{buscaColab ? 'Ninguém encontrado com essa busca.' : 'Nenhum colaborador cadastrado fora da base.'}</p>
        ) : (
          <div className="tabela-rolagem">
            <table className="tabela-itens">
              <thead>
                <tr>
                  <th>Crachá</th>
                  <th>Nome</th>
                  <th>Setor</th>
                  <th>Centro de custo</th>
                  <th>Origem</th>
                  <th>Ação</th>
                </tr>
              </thead>
              <tbody>
                {colaboradores.slice(0, 200).map((c) => (
                  <tr key={c.cracha}>
                    <td data-rotulo="Crachá" className="celula-destaque codigo">
                      {c.cracha}
                    </td>
                    <td data-rotulo="Nome">{c.nome}</td>
                    <td data-rotulo="Setor">{c.setor || '—'}</td>
                    <td data-rotulo="CC" className="codigo">
                      {c.centro_custo || '—'}
                    </td>
                    <td data-rotulo="Origem">
                      <span className={`selo ${c.origem === 'rh' ? 'selo-info' : ''}`}>{c.origem === 'rh' ? 'Relatório RH' : 'Manual'}</span>
                    </td>
                    <td data-rotulo="Ação">
                      <button type="button" className="botao botao-perigo botao-pequeno" onClick={() => excluirColaborador(c)}>
                        Excluir
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {colaboradores.length > 200 && <p className="vazio">Mostrando 200 de {colaboradores.length}. Use a busca.</p>}
          </div>
        )}

        <div className="bloco-importar">
          <h3>Importar relatório do RH (.xlsx)</h3>
          <p className="explicacao">
            O sistema acha as colunas pelo nome (CRACHÁ ou MATRÍCULA, NOME, SETOR, CENTRO DE CUSTO). Primeiro <strong>confira</strong>; nada é gravado até
            clicar em <strong>Gravar</strong>. Quem já está cadastrado é atualizado, não duplicado.
          </p>
          <div className="campos" style={{ alignItems: 'flex-end' }}>
            <label className="campo">
              Arquivo do RH
              <input
                type="file"
                accept=".xlsx,.xls"
                onChange={(e) => {
                  setArquivoRh(e.target.files?.[0] || null)
                  setImportacaoRh(null)
                }}
              />
            </label>
            <div className="acoes">
              <button type="button" className="botao botao-discreto" disabled={!arquivoRh || importandoRh} onClick={() => importarRh(false)}>
                1. Conferir
              </button>
              <button
                type="button"
                className="botao botao-primario"
                disabled={!arquivoRh || importandoRh || !importacaoRh || importacaoRh.gravado}
                title={!importacaoRh ? 'Confira a planilha primeiro' : ''}
                onClick={() => importarRh(true)}
              >
                {importandoRh ? 'Processando...' : '2. Gravar'}
              </button>
            </div>
          </div>
          {importacaoRh && (
            <div style={{ marginTop: '.75rem' }}>
              <MensagemStatus tipo={importacaoRh.gravado ? 'sucesso' : 'info'}>
                {importacaoRh.gravado ? 'Gravado: ' : 'Conferência (nada gravado ainda): '}
                <strong>{formatarNumero(importacaoRh.lidos || 0)}</strong> linha(s) lida(s), <strong>{formatarNumero(importacaoRh.novos || 0)}</strong>{' '}
                nova(s), <strong>{formatarNumero(importacaoRh.atualizados || 0)}</strong> atualizada(s),{' '}
                <strong>{formatarNumero(importacaoRh.ignorados || 0)}</strong> ignorada(s).
              </MensagemStatus>
              {Array.isArray(importacaoRh.avisos) && importacaoRh.avisos.length > 0 && (
                <details className="detalhes-avisos">
                  <summary>{importacaoRh.avisos.length} aviso(s)</summary>
                  <ul>
                    {importacaoRh.avisos.slice(0, 300).map((av, i) => (
                      <li key={i}>{typeof av === 'string' ? av : JSON.stringify(av)}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
