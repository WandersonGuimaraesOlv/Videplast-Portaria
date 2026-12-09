// Livro de Ocorrências da Guarita: registro cronológico imutável (apenas complementos podem ser anexados).
const { erro, textoLimpo, textoMultilinha, placaLivre, lerDataHora, idValido } = require('../shared');
const { exigirOperacaoOuGestor, exigirLeitura } = require('../identidade');
const LIMITE_FOTO = 5 * 1024 * 1024;

const CATEGORIAS = ['seguranca', 'patrimonio', 'transito_patio', 'rh_conduta', 'equipamento_guarita', 'outros'];
const GRAVIDADES = ['baixa', 'media', 'alta', 'critica'];
const TIPOS_IMAGEM = new Set(['image/jpeg', 'image/png', 'image/webp']);

function criarOcorrencias({ repo, turnos, agora = () => new Date().toISOString() }) {
  const t = turnos || { carimbo: async (u) => ({ turno: null, campos: { turno_id: null, registrado_por_cracha: u.cracha, registrado_por_nome: u.nome || u.cracha, registrado_por_funcao: '' } }), evento: async () => {} };

  async function listar(usuario, filtros = {}) {
    exigirLeitura(usuario, 'ocorrencias');
    const lista = await repo.listarOcorrencias({
      categoria: textoLimpo(filtros.categoria),
      gravidade: textoLimpo(filtros.gravidade),
      limite: 400,
    });
    return Promise.all(
      lista.map(async (item) => ({
        ...item,
        foto_url: item.foto_caminho ? await repo.urlAssinada(item.foto_caminho).catch(() => '') : '',
      }))
    );
  }

  async function registrar(usuario, corpo, arquivoFoto = null) {
    exigirOperacaoOuGestor(usuario);
    const marca = await t.carimbo(usuario, corpo);
    const titulo = textoLimpo(corpo.titulo);
    const relato = textoMultilinha(corpo.relato);
    if (!titulo) throw erro(400, 'Informe um título resumido para a ocorrência.');
    if (!relato || relato.length < 5) throw erro(400, 'Descreva o relato completo da ocorrência.');

    const categoria = CATEGORIAS.includes(corpo.categoria) ? corpo.categoria : 'seguranca';
    const gravidade = GRAVIDADES.includes(corpo.gravidade) ? corpo.gravidade : 'baixa';
    const placa = placaLivre(corpo.placa_relacionada);

    let fotoCaminho = '';
    if (arquivoFoto) {
      if (arquivoFoto.size > LIMITE_FOTO || (arquivoFoto.buffer && arquivoFoto.buffer.length > LIMITE_FOTO)) {
        throw erro(400, 'A foto passou de 5 MB. Tire de novo com menos resolução ou envie sem foto.');
      }
      if (!TIPOS_IMAGEM.has(arquivoFoto.mimetype)) {
        throw erro(400, 'Envie a foto em formato JPG, PNG ou WebP.');
      }
      const ext = arquivoFoto.mimetype === 'image/png' ? 'png' : arquivoFoto.mimetype === 'image/webp' ? 'webp' : 'jpg';
      fotoCaminho = `ocorrencias/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      await repo.enviarArquivo(fotoCaminho, arquivoFoto.buffer, arquivoFoto.mimetype);
    }

    const salvo = await repo.inserirOcorrencia({
      categoria,
      gravidade,
      portaria_posto: textoLimpo(corpo.portaria_posto) || (marca.turno && marca.turno.posto) || usuario.posto || 'Portaria Principal',
      turno: textoLimpo(corpo.turno) || (marca.turno && marca.turno.turno) || usuario.turno || '1º Turno',
      titulo,
      relato,
      envolvidos: textoLimpo(corpo.envolvidos),
      placa_relacionada: placa,
      complementos: [],
      foto_caminho: fotoCaminho,
      registrado_em: lerDataHora(corpo.registrado_em, 'a data/hora da ocorrência', agora()),
      ...marca.campos,
      criado_por: usuario.cracha,
      criado_por_nome: marca.campos.registrado_por_nome || usuario.nome || usuario.cracha,
    });
    await t.evento(marca, 'ocorrencia', { ocorrencia_id: salvo.id, gravidade, categoria });
    return salvo;
  }

  async function adicionarComplemento(usuario, idParam, corpo) {
    exigirOperacaoOuGestor(usuario);
    const marca = await t.carimbo(usuario, corpo);
    const texto = textoMultilinha(corpo.texto);
    if (!texto) throw erro(400, 'Escreva o texto do complemento.');

    const atual = await repo.buscarOcorrencia(idValido(idParam, 'Ocorrência'));
    if (!atual) throw erro(404, 'Ocorrência não encontrada.');

    const complementos = [
      ...(Array.isArray(atual.complementos) ? atual.complementos : []),
      {
        texto,
        autor_cracha: marca.campos.registrado_por_cracha || usuario.cracha,
        autor_nome: marca.campos.registrado_por_nome || usuario.nome || usuario.cracha,
        autor_funcao: marca.campos.registrado_por_funcao,
        criado_em: agora(),
      },
    ];

    const salvo = await repo.atualizarComplementosOcorrencia(atual.id, complementos);
    await t.evento(marca, 'ocorrencia_complemento', { ocorrencia_id: atual.id });
    return salvo;
  }

  return { listar, registrar, adicionarComplemento };
}

module.exports = { criarOcorrencias };
