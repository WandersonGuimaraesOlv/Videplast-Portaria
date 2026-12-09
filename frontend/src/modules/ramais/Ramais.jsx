import { useEffect, useMemo, useState } from 'react'
import { apagar, chamarApi, enviarJson } from '../../shared/lib/api.js'
import MensagemStatus from '../../shared/components/MensagemStatus.jsx'

const VAZIO = { ramal: '', nome: '', setor: '', observacao: '' }
const semAcento = (t) =>
  String(t || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()

/** Aba "Ramais": a lista da planilha (aba Ramal), com busca rápida para a guarita. */
export default function Ramais({ usuario, versao, onMudou }) {
  const [ramais, setRamais] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [busca, setBusca] = useState('')
  const [form, setForm] = useState(VAZIO)
  const [editando, setEditando] = useState(null)
  const [erro, setErro] = useState('')
  const [sucesso, setSucesso] = useState('')
  const podeEditar = usuario.gestor || usuario.operador

  useEffect(() => {
    chamarApi('/ramais').then((r) => {
      if (r.sucesso) setRamais(r.ramais || [])
      else setErro(r.erro)
      setCarregando(false)
    })
  }, [versao])

  const visiveis = useMemo(() => {
    const termo = semAcento(busca.trim())
    if (!termo) return ramais
    return ramais.filter((r) => semAcento(`${r.ramal} ${r.nome} ${r.setor} ${r.observacao}`).includes(termo))
  }, [ramais, busca])

  function editar(r) {
    setEditando(r.id)
    setForm({ ramal: r.ramal || '', nome: r.nome || '', setor: r.setor || '', observacao: r.observacao || '' })
    setSucesso('')
    setErro('')
  }

  function cancelar() {
    setEditando(null)
    setForm(VAZIO)
  }

  async function salvar(e) {
    e.preventDefault()
    setErro('')
    const r = editando ? await enviarJson(`/ramais/${editando}`, 'PUT', form) : await enviarJson('/ramais', 'POST', form)
    if (!r.sucesso) return setErro(r.erro)
    setSucesso(editando ? `Ramal ${r.ramal.ramal} atualizado.` : `Ramal ${r.ramal.ramal} cadastrado.`)
    cancelar()
    onMudou()
  }

  async function excluir(r) {
    if (!window.confirm(`Excluir o ramal ${r.ramal} (${r.nome || r.setor})?`)) return
    const resp = await apagar(`/ramais/${r.id}`)
    if (!resp.sucesso) return setErro(resp.erro)
    setSucesso(`Ramal ${r.ramal} excluído.`)
    onMudou()
  }

  return (
    <div className="conteudo">
      <MensagemStatus tipo="erro">{erro}</MensagemStatus>
      <MensagemStatus tipo="sucesso">{sucesso}</MensagemStatus>

      <section className="cartao">
        <div className="cabecalho-cartao">
          <div>
            <h2>Ramais ({ramais.length})</h2>
            <p className="explicacao">Lista de ramais da empresa para a guarita achar rápido quem chamar.</p>
          </div>
        </div>

        <div className="filtros">
          <label className="campo campo-busca">
            Buscar
            <input
              type="search"
              placeholder="Ramal, nome ou setor"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              autoFocus
            />
          </label>
        </div>

        {carregando ? (
          <p className="vazio">Carregando...</p>
        ) : visiveis.length === 0 ? (
          <p className="vazio">{ramais.length ? 'Nenhum ramal encontrado com essa busca.' : 'Nenhum ramal cadastrado ainda.'}</p>
        ) : (
          <div className="tabela-rolagem">
            <table className="tabela-itens">
              <thead>
                <tr>
                  <th>Ramal</th>
                  <th>Nome</th>
                  <th>Setor</th>
                  <th>Observação</th>
                  {podeEditar && <th></th>}
                </tr>
              </thead>
              <tbody>
                {visiveis.map((r) => (
                  <tr key={r.id} className={r.ativo === false ? 'linha-inativa' : ''}>
                    <td data-rotulo="Ramal">
                      <strong>{r.ramal}</strong>
                    </td>
                    <td data-rotulo="Nome">{r.nome || '—'}</td>
                    <td data-rotulo="Setor">{r.setor || '—'}</td>
                    <td data-rotulo="Observação">{r.observacao || ''}</td>
                    {podeEditar && (
                      <td data-rotulo="">
                        <div className="acoes">
                          <button type="button" className="botao botao-discreto botao-pequeno" onClick={() => editar(r)}>
                            Editar
                          </button>
                          {usuario.gestor && (
                            <button type="button" className="botao botao-perigo botao-pequeno" onClick={() => excluir(r)}>
                              Excluir
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {podeEditar && (
        <section className="cartao">
          <h2>{editando ? 'Editar ramal' : 'Novo ramal'}</h2>
          <form className="campos" style={{ alignItems: 'flex-end' }} onSubmit={salvar}>
            <label className="campo campo-curto">
              Ramal *
              <input type="text" inputMode="numeric" value={form.ramal} onChange={(e) => setForm({ ...form, ramal: e.target.value })} required />
            </label>
            <label className="campo">
              Nome
              <input type="text" value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} />
            </label>
            <label className="campo">
              Setor
              <input type="text" value={form.setor} onChange={(e) => setForm({ ...form, setor: e.target.value })} />
            </label>
            <label className="campo campo-largo">
              Observação
              <input type="text" value={form.observacao} onChange={(e) => setForm({ ...form, observacao: e.target.value })} />
            </label>
            <div className="acoes">
              <button type="submit" className="botao botao-primario">
                {editando ? 'Salvar' : 'Cadastrar'}
              </button>
              {editando && (
                <button type="button" className="botao botao-discreto" onClick={cancelar}>
                  Cancelar
                </button>
              )}
            </div>
          </form>
        </section>
      )}
    </div>
  )
}
