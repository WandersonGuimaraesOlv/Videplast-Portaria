// Quem está registrando no turno (porteiro ou vigilante), escolhido na barra do turno no topo da tela.
// Todo POST de registro manda { registrado_por: obterRegistradoPor() } (docs/ESPECIFICACAO-V2.md).
const CHAVE = 'portaria-videplast:registrado_por'
const EVENTO = 'portaria-registrado-por'

export function obterRegistradoPor() {
  try {
    const v = window.localStorage.getItem(CHAVE)
    return v === 'porteiro' || v === 'vigilante' || v === 'substituto' ? v : ''
  } catch {
    return ''
  }
}

export function definirRegistradoPor(valor) {
  try {
    window.localStorage.setItem(CHAVE, valor)
  } catch {
    // sem problema: vale só nesta tela
  }
  window.dispatchEvent(new CustomEvent(EVENTO, { detail: valor }))
}

/** Avisa quando muda (para a barra e os formulários mostrarem o nome certo). */
export function aoMudarRegistradoPor(funcao) {
  const h = (e) => funcao(e.detail)
  window.addEventListener(EVENTO, h)
  return () => window.removeEventListener(EVENTO, h)
}

/** Junta registrado_por ao corpo de um registro. */
export const comRegistradoPor = (corpo = {}) => ({ ...corpo, registrado_por: obterRegistradoPor() || undefined })
