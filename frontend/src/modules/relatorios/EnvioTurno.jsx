import { useEffect, useState } from 'react'
import { chamarApi } from '../../shared/lib/api.js'
import { formatarDataHora } from '../../shared/lib/formatadores.js'
import MensagemStatus from '../../shared/components/MensagemStatus.jsx'
import { BotoesEnvioTurno } from '../turnos/RelatorioTurno.jsx'

/** E-mail e PDF do relatório de um turno fechado, sem precisar ir até a aba Turnos. */
export default function EnvioTurno({ versao }) {
  const [turnos, setTurnos] = useState(null)
  const [escolhido, setEscolhido] = useState('')
  const [relatorio, setRelatorio] = useState(null)
  const [erro, setErro] = useState('')

  useEffect(() => {
    chamarApi('/turnos').then((r) => {
      if (!r.sucesso) return setErro(r.erro)
      const fechados = (r.turnos || []).filter((t) => t.status !== 'aberto').slice(0, 60)
      setTurnos(fechados)
      setEscolhido((atual) => atual || (fechados[0] ? String(fechados[0].id) : ''))
    })
  }, [versao])

  useEffect(() => {
    let ativo = true
    setRelatorio(null)
    if (escolhido) {
      chamarApi(`/turnos/${escolhido}/relatorio`).then((r) => {
        if (!ativo) return
        if (r.sucesso) setRelatorio(r.relatorio)
        else setErro(r.erro)
      })
    }
    return () => {
      ativo = false
    }
  }, [escolhido, versao])

  return (
    <section className="cartao">
      <div className="cabecalho-cartao">
        <div>
          <h2>E-mail do turno para a gestão</h2>
          <p className="explicacao">Escolha o turno fechado e envie pelo Outlook, ou salve o resumo em PDF.</p>
        </div>
      </div>
      <MensagemStatus tipo="erro">{erro}</MensagemStatus>
      {turnos && turnos.length === 0 && <p className="vazio">Nenhum turno fechado ainda. Feche um turno para liberar o e-mail e o PDF.</p>}
      {turnos && turnos.length > 0 && (
        <>
          <label className="campo">
            Turno
            <select value={escolhido} onChange={(e) => setEscolhido(e.target.value)}>
              {turnos.map((t) => (
                <option key={t.id} value={t.id}>
                  {formatarDataHora(t.aberto_em)} · {t.turno} · {t.posto}
                </option>
              ))}
            </select>
          </label>
          {relatorio ? <BotoesEnvioTurno relatorio={relatorio} /> : <p className="vazio">Carregando o turno...</p>}
        </>
      )}
    </section>
  )
}
