// Reduz a foto no navegador antes de enviar (celular da guarita tira fotos de 4 a 12 MB).
// Converte para JPEG com o lado maior até `ladoMaximo` px. Se algo falhar, devolve o arquivo original.

export const LIMITE_FOTO_BYTES = 5 * 1024 * 1024

function carregarComoImagem(arquivo) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(arquivo)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Não consegui abrir a imagem.'))
    }
    img.src = url
  })
}

async function carregarImagem(arquivo) {
  // createImageBitmap respeita a rotação EXIF da câmera do celular; o <img> é o plano B.
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(arquivo, { imageOrientation: 'from-image' })
    } catch {
      // alguns navegadores não aceitam a opção: tenta pelo <img>
    }
  }
  return carregarComoImagem(arquivo)
}

function canvasParaBlob(canvas, qualidade) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Falha ao gerar o JPEG.'))), 'image/jpeg', qualidade)
  })
}

/**
 * Devolve { arquivo, reduzida, largura, altura }.
 * `arquivo` é um File JPEG reduzido ou, se não der para reduzir, o original.
 */
export async function reduzirFoto(arquivo, { ladoMaximo = 1600, qualidade = 0.8 } = {}) {
  if (!arquivo || !String(arquivo.type || '').startsWith('image/')) {
    return { arquivo, reduzida: false, largura: 0, altura: 0 }
  }
  try {
    const imagem = await carregarImagem(arquivo)
    const larguraOriginal = imagem.width || imagem.naturalWidth
    const alturaOriginal = imagem.height || imagem.naturalHeight
    if (!larguraOriginal || !alturaOriginal) throw new Error('Imagem sem tamanho.')

    const escala = Math.min(1, ladoMaximo / Math.max(larguraOriginal, alturaOriginal))
    const largura = Math.max(1, Math.round(larguraOriginal * escala))
    const altura = Math.max(1, Math.round(alturaOriginal * escala))

    const canvas = document.createElement('canvas')
    canvas.width = largura
    canvas.height = altura
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas indisponível.')
    ctx.fillStyle = '#ffffff' // PNG com transparência não fica preto no JPEG
    ctx.fillRect(0, 0, largura, altura)
    ctx.drawImage(imagem, 0, 0, largura, altura)
    if (typeof imagem.close === 'function') imagem.close()

    const blob = await canvasParaBlob(canvas, qualidade)

    // Já era um JPEG pequeno e menor que o resultado: manda o original.
    if (escala === 1 && arquivo.type === 'image/jpeg' && arquivo.size <= blob.size) {
      return { arquivo, reduzida: false, largura, altura }
    }

    const nomeBase = String(arquivo.name || 'foto').replace(/\.[^.]+$/, '') || 'foto'
    const reduzido =
      typeof File === 'function'
        ? new File([blob], `${nomeBase}.jpg`, { type: 'image/jpeg', lastModified: Date.now() })
        : blob
    return { arquivo: reduzido, reduzida: true, largura, altura }
  } catch {
    return { arquivo, reduzida: false, largura: 0, altura: 0 }
  }
}

export function formatarTamanhoArquivo(bytes) {
  const n = Number(bytes) || 0
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`
  return `${Math.max(1, Math.round(n / 1024)).toLocaleString('pt-BR')} KB`
}
