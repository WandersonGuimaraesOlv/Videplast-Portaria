import { API_BASE } from '../../app/config.js'

const CHAVE_DEV_USUARIO = 'portaria-videplast:dev-usuario'

export function ehHostLocal() {
  if (typeof window === 'undefined') return false
  const h = window.location.hostname
  return h === 'localhost' || h === '127.0.0.1'
}

export function obterUsuarioDev() {
  if (!ehHostLocal()) return ''
  try {
    return window.localStorage.getItem(CHAVE_DEV_USUARIO) || ''
  } catch {
    return ''
  }
}

export function definirUsuarioDev(cracha) {
  if (!ehHostLocal()) return
  const limpo = String(cracha || '').trim()
  try {
    if (limpo) {
      window.localStorage.setItem(CHAVE_DEV_USUARIO, limpo)
      document.cookie = `portaria_dev_usuario=${encodeURIComponent(limpo)}; path=/; SameSite=Lax`
    } else {
      window.localStorage.removeItem(CHAVE_DEV_USUARIO)
      document.cookie = 'portaria_dev_usuario=; path=/; max-age=0'
    }
  } catch {
    // sem problema
  }
}

/**
 * Chamada à API do backend. Sempre devolve { sucesso, ... } e nunca lança erro de rede,
 * para a tela mostrar a mensagem em vez de quebrar.
 */
export async function chamarApi(caminho, opcoes = {}) {
  try {
    const devUsuario = obterUsuarioDev()
    const headers = { ...(opcoes.headers || {}) }
    if (devUsuario && !headers['X-Usuario']) {
      headers['X-Usuario'] = devUsuario
    }
    const resposta = await fetch(`${API_BASE}${caminho}`, { credentials: 'same-origin', ...opcoes, headers })
    const tipo = resposta.headers.get('content-type') || ''
    if (resposta.redirected || tipo.includes('text/html')) {
      return { sucesso: false, erro: 'Sua entrada no Portal de Acesso venceu. Recarregue a página (F5) para entrar de novo.' }
    }
    const corpo = await resposta.json().catch(() => null)
    if (!corpo) return { sucesso: false, erro: `Resposta inválida do servidor (HTTP ${resposta.status}).` }
    return corpo
  } catch {
    return { sucesso: false, erro: 'Não foi possível alcançar o servidor. Verifique a rede.' }
  }
}

export const enviarJson = (caminho, metodo, corpo) =>
  chamarApi(caminho, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo ?? {}) })

export const enviarFormulario = (caminho, formData) => chamarApi(caminho, { method: 'POST', body: formData })

export const apagar = (caminho) => chamarApi(caminho, { method: 'DELETE' })

export const urlApi = (caminho) => `${API_BASE}${caminho}`
