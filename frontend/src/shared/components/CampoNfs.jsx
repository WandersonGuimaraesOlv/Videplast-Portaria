import { useState } from 'react'

/** Número da NF dentro da chave de acesso NF-e (44 dígitos): posições 26 a 34 (nNF). */
export function nfDaChave(chave) {
  const d = String(chave || '').replace(/\D/g, '')
  if (d.length !== 44) return ''
  return d.slice(25, 34).replace(/^0+/, '') || '0'
}

/** Quebra um texto ("123/456, 789" ou chaves de 44 dígitos) em números de NF normalizados, sem repetir. */
export function separarNfs(texto) {
  const saida = []
  String(texto || '')
    .split(/[\/,;\s]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .forEach((t) => {
      const digitos = t.replace(/\D/g, '')
      if (!digitos) return
      const nf = digitos.length === 44 ? nfDaChave(digitos) : String(Number(digitos))
      if (nf && nf !== '0' && !saida.includes(nf)) saida.push(nf)
    })
  return saida
}

/**
 * Campo de várias NFs em "chips". Digite e tecle Enter, vírgula ou barra; bipar a chave de 44 dígitos
 * adiciona a NF. O Enter do leitor USB não envia o formulário.
 */
export default function CampoNfs({ valor = [], aoMudar, rotulo = 'NFs', dica = '', obrigatorio = false, id = 'campo-nfs' }) {
  const [texto, setTexto] = useState('')

  function adicionar(bruto) {
    const novas = separarNfs(bruto).filter((n) => !valor.includes(n))
    if (novas.length) aoMudar([...valor, ...novas])
    setTexto('')
  }

  function remover(nf) {
    aoMudar(valor.filter((n) => n !== nf))
  }

  return (
    <div className="campo campo-nfs">
      <label htmlFor={id}>
        {rotulo}
        {obrigatorio ? ' *' : ''}
      </label>
      <div className="chips-nf">
        {valor.map((nf) => (
          <span key={nf} className="etiqueta">
            NF {nf}
            <button type="button" title={`Tirar a NF ${nf}`} aria-label={`Tirar a NF ${nf}`} onClick={() => remover(nf)}>
              ×
            </button>
          </span>
        ))}
        <input
          id={id}
          type="text"
          inputMode="numeric"
          placeholder={valor.length ? 'Mais uma NF...' : 'Digite a NF e tecle Enter, ou bipe a chave NF-e'}
          value={texto}
          onChange={(e) => {
            const v = e.target.value
            // chave bipada inteira ou separador digitado: adiciona na hora
            if (v.replace(/\D/g, '').length >= 44 || /[\/,;]$/.test(v)) adicionar(v)
            else setTexto(v)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              if (texto.trim()) adicionar(texto)
            } else if (e.key === 'Backspace' && !texto && valor.length) {
              remover(valor[valor.length - 1])
            }
          }}
          onBlur={() => {
            if (texto.trim()) adicionar(texto)
          }}
          onPaste={(e) => {
            const colado = e.clipboardData.getData('text')
            if (/[\/,;\s]/.test(colado.trim()) || colado.replace(/\D/g, '').length === 44) {
              e.preventDefault()
              adicionar(`${texto} ${colado}`)
            }
          }}
        />
      </div>
      {dica && <small>{dica}</small>}
    </div>
  )
}
